'use strict';
/*
 * Builds a crossword from a question bank, in the same shape the frontend
 * uses for its daily puzzles:
 *
 *   {
 *     rows: ["CACHE..", ".....", ...],   // letters are answer squares, "." is empty space
 *     wordBank: { CACHE: { title, url?, clues: { across, down }, examples? }, ... }
 *   }
 *
 * Every across/down run of 2+ letters in `rows` is exactly one placed answer:
 * words only meet at crossings and never touch side by side.
 */

const WORDS_PER_PUZZLE = 10;  // target number of answers in a grid
const LAYOUT_ATTEMPTS = 40;   // random layouts tried; the best one wins
const MAX_SIZE = 13;          // max rows/columns

const DELTA = { across: [0, 1], down: [1, 0] };
const key = (r, c) => `${r},${c}`;

function shuffle(items, random) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function tryLayout(entries, random) {
  const pool = shuffle(entries.slice(), random).slice(0, WORDS_PER_PUZZLE + 4);
  pool.sort((a, b) => b.answer.length - a.answer.length);

  const cells = new Map(); // key -> { letter, across, down }
  const placed = [];
  const bounds = { minR: 0, maxR: 0, minC: 0, maxC: 0 };

  function canPlace(word, r, c, dir) {
    const [dr, dc] = DELTA[dir];
    const len = word.length;
    if (cells.has(key(r - dr, c - dc)) || cells.has(key(r + dr * len, c + dc * len))) return -1;
    const endR = r + dr * (len - 1);
    const endC = c + dc * (len - 1);
    if (Math.max(bounds.maxR, endR) - Math.min(bounds.minR, r) + 1 > MAX_SIZE) return -1;
    if (Math.max(bounds.maxC, endC) - Math.min(bounds.minC, c) + 1 > MAX_SIZE) return -1;

    let crossings = 0;
    for (let i = 0; i < len; i++) {
      const rr = r + dr * i;
      const cc = c + dc * i;
      const cell = cells.get(key(rr, cc));
      if (cell) {
        if (cell.letter !== word[i] || cell[dir]) return -1;
        crossings++;
      } else if (cells.has(key(rr + dc, cc + dr)) || cells.has(key(rr - dc, cc - dr))) {
        return -1; // would touch a parallel neighbour
      }
    }
    return crossings === len ? -1 : crossings;
  }

  function place(entry, r, c, dir) {
    const [dr, dc] = DELTA[dir];
    for (let i = 0; i < entry.answer.length; i++) {
      const rr = r + dr * i;
      const cc = c + dc * i;
      const cell = cells.get(key(rr, cc)) || { letter: entry.answer[i], across: false, down: false };
      cell[dir] = true;
      cells.set(key(rr, cc), cell);
      bounds.minR = Math.min(bounds.minR, rr); bounds.maxR = Math.max(bounds.maxR, rr);
      bounds.minC = Math.min(bounds.minC, cc); bounds.maxC = Math.max(bounds.maxC, cc);
    }
    placed.push({ ...entry, r, c, dir });
  }

  function findSpot(entry) {
    const options = [];
    for (const [k, cell] of cells) {
      const [r, c] = k.split(',').map(Number);
      for (let i = 0; i < entry.answer.length; i++) {
        if (entry.answer[i] !== cell.letter) continue;
        for (const dir of ['across', 'down']) {
          if (cell[dir]) continue;
          const [dr, dc] = DELTA[dir];
          if (canPlace(entry.answer, r - dr * i, c - dc * i, dir) > 0) {
            options.push({ r: r - dr * i, c: c - dc * i, dir });
          }
        }
      }
    }
    return options.length ? options[Math.floor(random() * options.length)] : null;
  }

  place(pool[0], 0, 0, random() < 0.5 ? 'across' : 'down');
  let remaining = pool.slice(1);
  let progress = true;
  while (progress && placed.length < WORDS_PER_PUZZLE && remaining.length) {
    progress = false;
    const next = [];
    for (const entry of remaining) {
      if (placed.length >= WORDS_PER_PUZZLE) break;
      const spot = findSpot(entry);
      if (spot) { place(entry, spot.r, spot.c, spot.dir); progress = true; }
      else next.push(entry);
    }
    remaining = next;
  }

  const height = bounds.maxR - bounds.minR + 1;
  const width = bounds.maxC - bounds.minC + 1;
  const score = placed.length * 1000 - height * width - Math.abs(height - width) * 5;
  return { placed, bounds, score };
}

/**
 * @param {{ id, name, source, entries: [{ clue, answer, title?, url?, examples? }] }} bank
 * @param {() => number} [random]  injectable for tests
 */
function buildPuzzle(bank, random = Math.random) {
  let best = null;
  for (let t = 0; t < LAYOUT_ATTEMPTS; t++) {
    const layout = tryLayout(bank.entries, random);
    if (!best || layout.score > best.score) best = layout;
  }

  const { placed, bounds } = best;
  if (placed.length < 2) {
    throw Object.assign(
      new Error(`Couldn't build a crossword from "${bank.name}": its answers share too few letters.`),
      { status: 422 },
    );
  }
  const height = bounds.maxR - bounds.minR + 1;
  const width = bounds.maxC - bounds.minC + 1;
  const grid = Array.from({ length: height }, () => Array(width).fill('.'));
  const wordBank = {};

  for (const p of placed) {
    const [dr, dc] = DELTA[p.dir];
    for (let i = 0; i < p.answer.length; i++) {
      grid[p.r - bounds.minR + dr * i][p.c - bounds.minC + dc * i] = p.answer[i];
    }
    const source = { title: p.title || p.answer, clues: { across: p.clue, down: p.clue } };
    if (p.url) source.url = p.url;
    if (p.examples) source.examples = p.examples;
    wordBank[p.answer] = source;
  }

  return {
    id: `${bank.id}-${Date.now().toString(36)}${Math.floor(random() * 1e6).toString(36)}`,
    bankId: bank.id,
    title: bank.name,
    source: bank.source,
    rows: grid.map((row) => row.join('')),
    wordBank,
    relatedWords: [],
  };
}

module.exports = { buildPuzzle, MAX_SIZE };
