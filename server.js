'use strict';
/*
 * Code Daily — crossword backend. Node.js 18+, no dependencies.
 *
 *   npm start   ->  http://127.0.0.1:4173     (PORT and HOST env vars override)
 *   npm test    ->  runs test/*.test.js
 *
 * Puzzle sources
 *   Daily set      data/daily/puzzles.json   hand-made 7x7 grids, Wikipedia sources, code examples
 *   Topic banks    data/banks/*.json         question banks; the server builds a grid on request
 *   Uploads        memory only, per browser session (the page makes a new session id on every
 *                  load, so a refresh clears them; nothing is written to disk)
 *
 * API (JSON; the frontend sends an X-Session-Id header so uploads stay per-session)
 *   GET    /api/puzzle-data                          daily set (wordBank + layoutTemplates)
 *   GET    /api/puzzles/random?source=builtin|uploaded|all&exclude=<bankId>
 *                                                    random bank, returned as a ready-to-play puzzle
 *   GET    /api/banks                                list banks (built-in + this session's uploads)
 *   GET    /api/banks/random?source=&exclude=        random bank (raw clues/answers)
 *   GET    /api/banks/:id                            one bank (raw)
 *   GET    /api/banks/:id/puzzle                     one bank, as a ready-to-play puzzle
 *   POST   /api/uploads                              add banks for this session
 *   DELETE /api/uploads                              forget this session's uploads
 *   GET    /api/health
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { normalizeBank, extractBanks } = require('./lib/validate');
const { buildPuzzle } = require('./lib/layout');

const PUBLIC_DIR = path.join(__dirname, 'public');
const BANKS_DIR = path.join(__dirname, 'data', 'banks');
const DAILY_FILE = path.join(__dirname, 'data', 'daily', 'puzzles.json');

const MAX_BODY_BYTES = 1024 * 1024;     // 1 MB upload limit
const MAX_UPLOADED_BANKS = 25;          // per session
const SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_SESSIONS = 5000;

const securityHeaders = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};

/* ------------------------------------------------------------------ */
/* Built-in topic banks                                                */
/* ------------------------------------------------------------------ */
function loadBuiltinBanks() {
  const banks = new Map();
  if (!fs.existsSync(BANKS_DIR)) return banks;
  for (const file of fs.readdirSync(BANKS_DIR).filter((f) => f.endsWith('.json')).sort()) {
    const id = path.basename(file, '.json');
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(BANKS_DIR, file), 'utf8'));
      const { bank, errors, warnings } = normalizeBank(raw, id);
      warnings.forEach((w) => console.warn(`[banks] ${file}: ${w}`));
      if (!bank) { console.warn(`[banks] ${file} skipped: ${errors.join(' ')}`); continue; }
      banks.set(id, { ...bank, source: 'builtin' });
    } catch (err) {
      console.warn(`[banks] ${file} skipped: ${err.message}`);
    }
  }
  return banks;
}
const builtinBanks = loadBuiltinBanks();

/* ------------------------------------------------------------------ */
/* Per-session uploads (memory only)                                   */
/* ------------------------------------------------------------------ */
const sessions = new Map(); // sid -> { banks: Map, lastSeen, counter }

function getSession(req, create) {
  const sid = req.headers['x-session-id'];
  if (typeof sid !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(sid)) return null;
  let s = sessions.get(sid);
  if (!s && create) {
    if (sessions.size >= MAX_SESSIONS) evictOldestSession();
    s = { banks: new Map(), lastSeen: Date.now(), counter: 0 };
    sessions.set(sid, s);
  }
  if (s) s.lastSeen = Date.now();
  return s || null;
}

function evictOldestSession() {
  let oldest = null;
  for (const [sid, s] of sessions) if (!oldest || s.lastSeen < oldest[1].lastSeen) oldest = [sid, s];
  if (oldest) sessions.delete(oldest[0]);
}

setInterval(() => {
  const cutoff = Date.now() - SESSION_TTL_MS;
  for (const [sid, s] of sessions) if (s.lastSeen < cutoff) sessions.delete(sid);
}, 10 * 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const summary = (b) => ({ id: b.id, name: b.name, source: b.source, count: b.entries.length });
const fullBank = (b) => ({ id: b.id, name: b.name, source: b.source, entries: b.entries });
const parseSource = (v) => (['all', 'builtin', 'uploaded'].includes(v) ? v : 'all');

function banksFor(session, source = 'all') {
  const builtin = source === 'uploaded' ? [] : [...builtinBanks.values()];
  const uploaded = source === 'builtin' || !session ? [] : [...session.banks.values()];
  return [...builtin, ...uploaded];
}

function findBank(req, id) {
  return builtinBanks.get(id) || getSession(req, false)?.banks.get(id) || null;
}

function pickRandomBank(req, url) {
  const source = parseSource(url.searchParams.get('source'));
  const exclude = url.searchParams.get('exclude');
  const pool = banksFor(getSession(req, false), source);
  if (!pool.length) {
    throw httpError(404, source === 'uploaded' ? 'No uploaded banks in this session.' : 'No question banks available.');
  }
  const choices = pool.length > 1 ? pool.filter((b) => b.id !== exclude) : pool;
  return choices[Math.floor(Math.random() * choices.length)];
}

function httpError(status, message, extra) {
  return Object.assign(new Error(message), { status, extra });
}

function send(req, res, status, body, headers) {
  res.writeHead(status, { 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(req.method === 'HEAD' ? undefined : body);
}

function sendJson(req, res, status, data) {
  send(req, res, status, JSON.stringify(data), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY_BYTES) chunks.push(c);
      else if (size > MAX_BODY_BYTES * 8) req.destroy(); // abusive: stop reading entirely
    });
    req.on('end', () => {
      if (size > MAX_BODY_BYTES) reject(httpError(413, 'Upload is larger than 1 MB.'));
      else resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}

/* ------------------------------------------------------------------ */
/* API routes                                                          */
/* ------------------------------------------------------------------ */
// Each route: [pattern, { METHOD: handler(req, url, params) -> [status, data] }]
const routes = [
  [/^\/api\/health$/, {
    GET: () => [200, { ok: true, builtinBanks: builtinBanks.size }],
  }],

  [/^\/api\/puzzle-data$/, {
    GET: () => [200, JSON.parse(fs.readFileSync(DAILY_FILE, 'utf8'))],
  }],

  [/^\/api\/puzzles\/random$/, {
    GET: (req, url) => [200, buildPuzzle(pickRandomBank(req, url))],
  }],

  [/^\/api\/banks$/, {
    GET: (req) => [200, { banks: banksFor(getSession(req, false)).map(summary) }],
  }],

  [/^\/api\/banks\/random$/, {
    GET: (req, url) => [200, fullBank(pickRandomBank(req, url))],
  }],

  [/^\/api\/banks\/([^/]+)\/puzzle$/, {
    GET: (req, url, [id]) => {
      const bank = findBank(req, id);
      if (!bank) throw httpError(404, `Unknown bank "${id}".`);
      return [200, buildPuzzle(bank)];
    },
  }],

  [/^\/api\/banks\/([^/]+)$/, {
    GET: (req, url, [id]) => {
      const bank = findBank(req, id);
      if (!bank) throw httpError(404, `Unknown bank "${id}".`);
      return [200, fullBank(bank)];
    },
  }],

  [/^\/api\/uploads$/, {
    POST: async (req) => {
      const session = getSession(req, true);
      if (!session) throw httpError(400, 'Missing or invalid X-Session-Id header.');

      let payload;
      try {
        payload = JSON.parse(await readBody(req));
      } catch (err) {
        if (err.status) throw err;
        throw httpError(400, `Not valid JSON: ${err.message}`);
      }

      const rawBanks = extractBanks(payload);
      const room = MAX_UPLOADED_BANKS - session.banks.size;
      if (rawBanks.length > room) {
        throw httpError(400, `Too many banks: this session can hold ${MAX_UPLOADED_BANKS} uploaded banks (${room} left).`);
      }

      const added = [];
      const problems = [];
      rawBanks.forEach((raw, i) => {
        const label = raw && typeof raw.name === 'string' && raw.name.trim() ? `"${raw.name.trim()}"` : `bank ${i + 1}`;
        const id = `upload-${++session.counter}`;
        const { bank, errors, warnings } = normalizeBank(raw, id);
        warnings.forEach((w) => problems.push(`${label}: ${w}`));
        if (!bank) return errors.forEach((e) => problems.push(`${label}: ${e}`));
        const stored = { ...bank, source: 'uploaded' };
        session.banks.set(id, stored);
        added.push(summary(stored));
      });

      if (!added.length) throw httpError(400, 'No valid banks found in the upload.', { problems });
      return [201, { added, problems }];
    },
    DELETE: (req) => {
      const session = getSession(req, false);
      const removed = session ? session.banks.size : 0;
      if (session) session.banks.clear();
      return [200, { removed }];
    },
  }],
];

async function handleApi(req, res, pathname, url) {
  for (const [pattern, handlers] of routes) {
    const match = pattern.exec(pathname);
    if (!match) continue;

    const allowed = Object.keys(handlers);
    if (allowed.includes('GET')) allowed.push('HEAD');
    const handler = handlers[req.method === 'HEAD' ? 'GET' : req.method];
    if (!handler) {
      res.setHeader('Allow', allowed.join(', '));
      return sendJson(req, res, 405, { error: 'Method not allowed.' });
    }
    const params = match.slice(1); // pathname is already URL-decoded
    const [status, data] = await handler(req, url, params);
    return sendJson(req, res, status, data);
  }
  return sendJson(req, res, 404, { error: 'Not found.' });
}

/* ------------------------------------------------------------------ */
/* Static files (public/ only)                                         */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  const plain = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(req, res, 405, 'Method not allowed', { ...plain, Allow: 'GET, HEAD' });
  }
  const rel = pathname.endsWith('/') ? `${pathname}index.html` : pathname;
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(req, res, 404, 'Not found', plain);

  fs.readFile(file, (err, body) => {
    if (err) return send(req, res, 404, 'Not found', plain);
    send(req, res, 200, body, {
      'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
  });
}

/* ------------------------------------------------------------------ */
function createServer() {
  return http.createServer(async (req, res) => {
    Object.entries(securityHeaders).forEach(([name, value]) => res.setHeader(name, value));

    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return send(req, res, 400, 'Bad request', { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    }

    try {
      if (pathname.startsWith('/api/')) await handleApi(req, res, pathname, new URL(req.url, 'http://localhost'));
      else serveStatic(req, res, pathname);
    } catch (err) {
      if (!err.status) console.error(err);
      if (!res.headersSent) {
        sendJson(req, res, err.status || 500, { error: err.status ? err.message : 'Server error.', ...(err.extra || {}) });
      }
    }
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT ?? 4173);
  const host = process.env.HOST || '127.0.0.1';
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    console.error('PORT must be an integer between 1 and 65535.');
    process.exitCode = 1;
  } else {
    createServer().listen(port, host, () => {
      console.log(`Code Daily is available at http://${host}:${port}  (${builtinBanks.size} topic banks)`);
    });
  }
}

module.exports = { createServer };
