# Code Daily: a computer science crossword

The frontend ("Code Daily") and the backend run together as one small Node.js app with no dependencies.

## Run it

Requires Node.js 18 or newer.

```sh
npm start     # http://127.0.0.1:4173
npm test      # runs everything in test/
```

`PORT` and `HOST` environment variables override the defaults. Use `HOST=0.0.0.0` to allow connections from other machines.

## Puzzle sets

Players pick a set from the menu under the grid:

| Set | Where it comes from | Notes |
|---|---|---|
| **Daily set** | `data/daily/puzzles.json` | Six hand-made 7 × 7 grids with Wikipedia sources and Python/C/C++ examples. They rotate daily, and progress is saved in the browser. |
| **Topic banks** | `data/banks/*.json` (50 banks) | The server picks a random bank, avoiding the last one played, and builds a fresh grid on every **New crossword**. |
| **My uploads** | **Upload questions** button | Kept in server memory for that browser session only. Refreshing the page clears them, and nothing is written to disk. |

The chosen set (Daily or Topic banks) is remembered between visits. Theme, code-example language, the timer, hints and the win screen work the same in every set.

## Question bank format (topic banks and uploads)

```json
{
  "name": "Python Built-ins",
  "entries": [
    {
      "clue": "Writes text to the screen: `___('hi')`",
      "answer": "print",
      "title": "Print statement",
      "url": "https://en.wikipedia.org/wiki/Print_statement",
      "examples": { "python": { "code": "print('hi')", "output": "hi" } }
    },
    { "clue": "Counts items: `___(xs)`", "answer": "len" }
  ]
}
```

- **Required:** `clue` (or `hint`) and `answer`. Answers may contain only letters and must be 2–13 letters long; spaces and hyphens are removed. A bank needs at least 4 usable entries.
- **Optional:**
  - `title`: shown on the win screen.
  - `url`: an https link, shown on the win screen.
  - `examples`: code shown when the player reveals the answer. Keys are `python`, `c` or `cpp`, each with `code` and an optional `output` or `note`.
- Text in `` `backticks` `` is displayed as code.
- An upload can be one bank, an array of banks, or `{ "banks": [...] }`. Limits are 1 MB per upload and 25 banks per session. Invalid entries are skipped and reported.
- To add a permanent topic bank, put a `.json` file in `data/banks/` and restart the server. The file name becomes the bank's id.

`examples/` has two sample upload files.

## API

All responses are JSON and are not cached. The page sends an `X-Session-Id` header that it generates on each page load.

| Method | Path | Returns |
|---|---|---|
| GET | `/api/puzzle-data` | Daily set (`wordBank`, `layoutTemplates`, ...) |
| GET | `/api/puzzles/random?source=builtin\|uploaded\|all&exclude=<bankId>` | Random bank as a ready-to-play puzzle: `{ id, bankId, title, source, rows, wordBank }` |
| GET | `/api/banks/:id/puzzle` | One bank as a ready-to-play puzzle |
| GET | `/api/banks` | `{ banks: [{ id, name, source, count }] }` |
| GET | `/api/banks/random?source=&exclude=` | Random bank (raw entries) |
| GET | `/api/banks/:id` | One bank (raw entries) |
| POST | `/api/uploads` | `{ added, problems }` (201), or 400 / 413 with `error` and `problems` |
| DELETE | `/api/uploads` | `{ removed }` |
| GET | `/api/health` | `{ ok, builtinBanks }` |

In generated puzzles, `rows` uses letters for answer squares and `.` for empty space. Every across or down run of 2+ letters is exactly one answer in `wordBank`. If a bank's answers share too few letters to cross, the endpoint returns 422.

## Layout

```
server.js               HTTP server, security headers, API routes, static files from public/
lib/validate.js         Checks and cleans banks (built-in and uploaded)
lib/layout.js           Builds crossword grids from a bank
data/daily/             Daily 7 × 7 set
data/banks/             50 topic banks
public/                 Frontend (index.html, script.js, styles.css)
test/                   Node test runner suites (frontend/daily and API)
examples/               Sample upload files
```

Answers are sent to the browser so letters can be checked instantly, which means a determined player could find them in the browser's developer tools.
