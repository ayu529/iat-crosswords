const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createServer } = require("../server");

let server;
let origin;

before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

const session = (id) => ({ "X-Session-Id": id });

async function get(path, headers = {}) {
  const response = await fetch(`${origin}${path}`, { headers });
  return { response, data: await response.json() };
}

async function upload(body, headers) {
  const response = await fetch(`${origin}/api/uploads`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { response, data: await response.json() };
}

/** Every across/down run of 2+ letters must be an answer in the puzzle's wordBank, and vice versa. */
function assertPlayable(puzzle) {
  const { rows, wordBank } = puzzle;
  const height = rows.length;
  const width = rows[0].length;
  assert.ok(height >= 2 && height <= 13 && width >= 2 && width <= 13);
  assert.ok(rows.every((row) => row.length === width && /^[A-Z.]+$/.test(row)));

  const found = new Set();
  for (const [dr, dc] of [[0, 1], [1, 0]]) {
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const open = (rr, cc) => rr >= 0 && cc >= 0 && rr < height && cc < width && rows[rr][cc] !== ".";
        if (!open(r, c) || open(r - dr, c - dc)) continue;
        let word = "";
        for (let rr = r, cc = c; open(rr, cc); rr += dr, cc += dc) word += rows[rr][cc];
        if (word.length < 2) continue;
        assert.ok(wordBank[word], `Run ${word} is not an answer`);
        found.add(word);
      }
    }
  }
  assert.deepEqual([...found].sort(), Object.keys(wordBank).sort());
  for (const source of Object.values(wordBank)) {
    assert.equal(typeof source.title, "string");
    assert.equal(typeof source.clues.across, "string");
    assert.equal(typeof source.clues.down, "string");
  }
}

test("lists the 50 built-in topic banks", async () => {
  const { response, data } = await get("/api/banks");
  assert.equal(response.status, 200);
  assert.equal(data.banks.length, 50);
  assert.ok(data.banks.every((bank) => bank.source === "builtin" && bank.count >= 10));
});

test("builds a playable random topic puzzle in the frontend's shape", async () => {
  for (let i = 0; i < 25; i++) {
    const { response, data } = await get("/api/puzzles/random?source=builtin");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(data.source, "builtin");
    assert.ok(Object.keys(data.wordBank).length >= 7, `${data.bankId} placed too few words`);
    assertPlayable(data);
  }
});

test("every built-in bank produces a playable grid", async () => {
  const { data } = await get("/api/banks");
  for (const bank of data.banks) {
    const { response, data: puzzle } = await get(`/api/banks/${bank.id}/puzzle`);
    assert.equal(response.status, 200);
    assert.equal(puzzle.bankId, bank.id);
    assertPlayable(puzzle);
  }
});

test("random picks avoid the excluded bank", async () => {
  for (let i = 0; i < 20; i++) {
    const { data } = await get("/api/puzzles/random?exclude=git");
    assert.notEqual(data.bankId, "git");
  }
});

test("uploads stay inside one session and carry optional title, url and examples", async () => {
  const bank = {
    name: "Mine",
    entries: [
      {
        hint: "Says hello",
        answer: "print",
        title: "Print statement",
        url: "https://en.wikipedia.org/wiki/Print_statement",
        examples: { python: { code: "print('hi')", output: "hi" }, ruby: { code: "puts 1" } },
      },
      { clue: "Repeats", answer: "loop" },
      { clue: "Collection", answer: "list" },
      { clue: "Branch", answer: "if" },
      { clue: "Bad", answer: "x1", url: "javascript:alert(1)" },
    ],
  };
  const { response, data } = await upload(bank, session("session-one-1234"));
  assert.equal(response.status, 201);
  assert.equal(data.added.length, 1);
  assert.equal(data.added[0].count, 4);
  assert.ok(data.problems.some((p) => p.includes("ruby")));
  assert.ok(data.problems.some((p) => p.includes("x1")));

  const id = data.added[0].id;
  const mine = await get(`/api/banks/${id}`, session("session-one-1234"));
  const print = mine.data.entries.find((e) => e.answer === "PRINT");
  assert.equal(print.url, "https://en.wikipedia.org/wiki/Print_statement");
  assert.deepEqual(Object.keys(print.examples), ["python"]);

  const puzzle = await get("/api/puzzles/random?source=uploaded", session("session-one-1234"));
  assert.equal(puzzle.response.status, 200);
  assert.equal(puzzle.data.source, "uploaded");
  assertPlayable(puzzle.data);

  const other = await get(`/api/banks/${id}`, session("session-two-1234"));
  assert.equal(other.response.status, 404);
  const none = await get("/api/puzzles/random?source=uploaded", session("session-two-1234"));
  assert.equal(none.response.status, 404);

  const cleared = await fetch(`${origin}/api/uploads`, { method: "DELETE", headers: session("session-one-1234") });
  assert.deepEqual(await cleared.json(), { removed: 1 });
});

test("rejects bad uploads with useful messages", async () => {
  const s = session("session-bad-1234");
  const badJson = await upload("{nope", s);
  assert.equal(badJson.response.status, 400);
  assert.match(badJson.data.error, /Not valid JSON/);

  const tooFew = await upload({ name: "Tiny", entries: [{ clue: "a", answer: "ab" }] }, s);
  assert.equal(tooFew.response.status, 400);
  assert.ok(tooFew.data.problems.some((p) => /at least 4/.test(p)));

  const noSession = await upload({ name: "x", entries: [] }, {});
  assert.equal(noSession.response.status, 400);

  const huge = await upload("a".repeat(1024 * 1024 + 10), s);
  assert.equal(huge.response.status, 413);

  const unbuildable = await upload({
    name: "No overlap",
    entries: [{ clue: "a", answer: "abc" }, { clue: "b", answer: "def" }, { clue: "c", answer: "ghi" }, { clue: "d", answer: "jkl" }],
  }, s);
  assert.equal(unbuildable.response.status, 201);
  const built = await get(`/api/banks/${unbuildable.data.added[0].id}/puzzle`, s);
  assert.equal(built.response.status, 422);
  assert.match(built.data.error, /share too few letters/);
});

test("answers 405 with Allow for wrong methods on API routes", async () => {
  const response = await fetch(`${origin}/api/uploads`);
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("allow"), "POST, DELETE");
  const unknown = await fetch(`${origin}/api/nope`);
  assert.equal(unknown.status, 404);
});
