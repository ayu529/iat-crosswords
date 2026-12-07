'use strict';
/*
 * Validation / normalisation for question banks.
 * Used for both the built-in bank files and user uploads.
 *
 * Bank format:
 *   {
 *     "name": "Python Basics",
 *     "entries": [
 *       { "clue": "Python: `___('hi')` writes to the console", "answer": "print" },
 *       ...
 *     ]
 *   }
 *
 * - "hint" is accepted as an alias for "clue".
 * - Optional per entry: "title" (topic name), "url" (https link shown on the
 *   win screen) and "examples" ({ python|c|cpp: { code, output?, note? } },
 *   shown when the player reveals the answer).
 * - Answers are upper-cased; spaces and hyphens are removed ("black hole" -> BLACKHOLE).
 * - Wrap code in `backticks` to show it in a monospace font in the game.
 */

const LIMITS = Object.freeze({
  minEntries: 4,
  maxEntries: 200,
  minAnswer: 2,
  maxAnswer: 13, // must not exceed the grid size used by the frontend generator
  maxClue: 300,
  maxName: 80,
  maxTitle: 100,
  maxCode: 2000,
});

const CODE_LANGUAGES = ['python', 'c', 'cpp'];

/**
 * @returns {{ bank?: {id,name,entries}, errors: string[], warnings: string[] }}
 *   `bank` is present only when the bank is usable. Individual bad entries are
 *   skipped with a warning; the bank is rejected only if too few entries remain.
 */
function normalizeBank(raw, id) {
  const errors = [];
  const warnings = [];

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: ['A bank must be an object with "name" and "entries".'], warnings };
  }

  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, LIMITS.maxName) : '';
  if (!name) errors.push('Missing "name".');
  if (!Array.isArray(raw.entries)) errors.push('"entries" must be an array.');
  else if (raw.entries.length > LIMITS.maxEntries) {
    errors.push(`Too many entries (${raw.entries.length}); the limit is ${LIMITS.maxEntries}.`);
  }
  if (errors.length) return { errors, warnings };

  const entries = [];
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entry ${i + 1}`;
    if (!e || typeof e !== 'object') return warnings.push(`${where}: not an object, skipped.`);

    const clueRaw = typeof e.clue === 'string' ? e.clue : e.hint;
    const clue = typeof clueRaw === 'string' ? clueRaw.trim() : '';
    if (!clue) return warnings.push(`${where}: missing "clue", skipped.`);
    if (clue.length > LIMITS.maxClue) return warnings.push(`${where}: clue longer than ${LIMITS.maxClue} characters, skipped.`);

    if (typeof e.answer !== 'string') return warnings.push(`${where}: missing "answer", skipped.`);
    const answer = e.answer.toUpperCase().replace(/[\s-]+/g, '');
    if (!/^[A-Z]+$/.test(answer)) {
      return warnings.push(`${where}: answer "${e.answer}" may only contain letters A-Z, skipped.`);
    }
    if (answer.length < LIMITS.minAnswer || answer.length > LIMITS.maxAnswer) {
      return warnings.push(`${where}: answer "${e.answer}" must be ${LIMITS.minAnswer}-${LIMITS.maxAnswer} letters, skipped.`);
    }
    if (seen.has(answer)) return warnings.push(`${where}: duplicate answer "${answer}", skipped.`);

    // Optional extras (same meaning as in the daily puzzle data).
    const entry = { clue, answer };
    if (e.title !== undefined) {
      if (typeof e.title === 'string' && e.title.trim() && e.title.length <= LIMITS.maxTitle) entry.title = e.title.trim();
      else warnings.push(`${where}: "title" ignored (must be text up to ${LIMITS.maxTitle} characters).`);
    }
    if (e.url !== undefined) {
      if (isSafeUrl(e.url)) entry.url = e.url;
      else warnings.push(`${where}: "url" ignored (must be an https:// link).`);
    }
    if (e.examples !== undefined) {
      const { examples, problem } = normalizeExamples(e.examples);
      if (examples) entry.examples = examples;
      if (problem) warnings.push(`${where}: ${problem}`);
    }

    seen.add(answer);
    entries.push(entry);
  });

  if (entries.length < LIMITS.minEntries) {
    errors.push(`Needs at least ${LIMITS.minEntries} valid entries (found ${entries.length}).`);
    return { errors, warnings };
  }
  return { bank: { id, name, entries }, errors, warnings };
}

function isSafeUrl(value) {
  if (typeof value !== 'string' || value.length > 500) return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

/** { python|c|cpp: { code, output?, note? } } -> cleaned copy, or a reason it was dropped. */
function normalizeExamples(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { problem: '"examples" ignored (must be an object keyed by python, c or cpp).' };
  }
  const examples = {};
  const dropped = [];
  for (const [lang, ex] of Object.entries(raw)) {
    const ok = CODE_LANGUAGES.includes(lang) && ex && typeof ex === 'object' &&
      typeof ex.code === 'string' && ex.code.length > 0 && ex.code.length <= LIMITS.maxCode &&
      ['output', 'note'].every((k) => ex[k] === undefined || (typeof ex[k] === 'string' && ex[k].length <= LIMITS.maxClue));
    if (!ok) { dropped.push(lang); continue; }
    examples[lang] = { code: ex.code };
    if (ex.output !== undefined) examples[lang].output = ex.output;
    if (ex.note !== undefined) examples[lang].note = ex.note;
  }
  const problem = dropped.length
    ? `example(s) for ${dropped.join(', ')} ignored (languages: ${CODE_LANGUAGES.join(', ')}; "code" required).`
    : undefined;
  return { examples: Object.keys(examples).length ? examples : undefined, problem };
}

/** Accepts a single bank, an array of banks, or { "banks": [...] }. */
function extractBanks(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object' && Array.isArray(payload.banks)) return payload.banks;
  return [payload];
}

module.exports = { normalizeBank, extractBanks, LIMITS };
