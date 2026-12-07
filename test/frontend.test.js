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

test("serves the app with restrictive browser security headers", async () => {
  const response = await fetch(origin);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("x-frame-options"), "DENY");
  const page = await response.text();
  assert.match(page, /Daily computer science crossword/);
  assert.match(page, /How to play/);
  assert.match(page, /class="guide-header-button" id="guide-open"/);
  assert.match(page, /id="win-done" type="button">Generate new crossword/);
  assert.match(page, /Some longer computer science terms are abbreviated/);
  assert.match(page, /name="code-language" value="python"/);
  assert.match(page, /name="code-language" value="c"/);
  assert.match(page, /name="code-language" value="cpp"/);
});

test("serves the finite puzzle source as JSON without caching", async () => {
  const response = await fetch(`${origin}/api/puzzle-data`);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(data.coreSets.length >= 5);
  assert.ok(data.miniPairs.length >= 1);
  assert.equal(data.layoutTemplates.length, 6);
  assert.equal(data.wordBank.LADY, undefined);
  assert.equal(data.wordBank.WALL, undefined);
  assert.equal(data.wordBank.AREA, undefined);
  assert.equal(data.wordBank.LEAD, undefined);
  assert.equal(data.wordBank.BALL, undefined);
  assert.equal(data.wordBank.RO.clues.down, "A two-letter abbreviation for a file permission that allows reading but not modifying.");
  for (const language of ["python", "c", "cpp"]) {
    assert.ok(data.wordBank.RUN.examples[language].code);
    assert.equal(data.wordBank.RUN.examples[language].output, "Hello, world!");
  }
  assert.equal(data.wordBank.RUN.examples.python.code, 'print("Hello, world!")');
  assert.ok(data.wordBank.INPUT.examples.python.code.includes('input("Name: ")'));
  assert.ok(data.wordBank.INPUT.examples.c.code.includes("scanf"));
  assert.ok(data.wordBank.INPUT.examples.cpp.code.includes("std::getline"));
  assert.equal(data.wordBank.BOOLEAN.title, "Boolean data type");
  assert.equal(data.wordBank.MODUS.title, "Modus ponens");
  assert.equal(data.wordBank.PONENS.title, "Modus ponens");
  assert.match(data.wordBank.MODUS.clues.across, /____ tollens.*Q is false/);
  assert.match(data.wordBank.MODUS.clues.down, /____ ponens.*P is true/);
  assert.match(data.wordBank.PONENS.clues.across, /concludes Q when P leads to Q and P is true/);
  assert.match(data.wordBank.UDF.clues.across, /user-defined function.*write yourself/);
  assert.match(data.wordBank.SSO.clues.across, /single sign-on.*one login/);
  assert.ok(data.coreSets.some((core) => core.words.includes("FALSE")));
  assert.ok(data.coreSets.some((core) => core.words.includes("MODUS")));
  assert.ok(data.coreSets.some((core) => core.words.includes("RAM") && core.words.includes("AGO")));
  assert.equal(data.wordBank.VIM, undefined);
  assert.equal(data.wordBank.ISO, undefined);
  assert.ok(data.coreSets.some((core) => core.relatedWords?.includes("TOLLENS")));
  assert.ok(data.coreSets.some((core) => core.relatedWords?.includes("PONENS")));
});

test("serves 6 unique technical 7 by 7 layouts", async () => {
  const response = await fetch(`${origin}/api/puzzle-data`);
  const data = await response.json();
  const layouts = data.layoutTemplates;
  const masks = new Set();
  let foundReadOnlyDownEntry = false;

  assert.equal(layouts.length, 6);
  layouts.forEach((layout) => {
    assert.equal(layout.rows.length, 7);
    assert.ok(layout.rows.every((row) => /^[A-Z#]{7}$/.test(row)));
    masks.add(layout.rows.map((row) => row.replace(/[A-Z]/g, ".")).join(""));

    let entryCount = 0;
    let numberedCellCount = 0;
    for (let row = 0; row < 7; row += 1) {
      for (let column = 0; column < 7; column += 1) {
        if (layout.rows[row][column] === "#") continue;
        const startsAcross = column === 0 || layout.rows[row][column - 1] === "#";
        const startsDown = row === 0 || layout.rows[row - 1][column] === "#";
        if (!startsAcross && !startsDown) continue;

        let hasEntry = false;
        for (const direction of ["across", "down"]) {
          let answer = "";
          for (let offset = 0; offset < 7; offset += 1) {
            const currentRow = direction === "down" ? row + offset : row;
            const currentColumn = direction === "across" ? column + offset : column;
            if (currentRow >= 7 || currentColumn >= 7 || layout.rows[currentRow][currentColumn] === "#") break;
            answer += layout.rows[currentRow][currentColumn];
          }
          if (startsAcross && direction === "across" && answer.length >= 2) hasEntry = true;
          if (startsDown && direction === "down" && answer.length >= 2) hasEntry = true;
        }
        assert.equal(hasEntry, true, `Numbered square at ${row + 1},${column + 1} in ${layout.id} has no entry`);
        numberedCellCount += 1;
      }
    }
    assert.ok(numberedCellCount >= 6);

    for (const direction of ["across", "down"]) {
      for (let line = 0; line < 7; line += 1) {
        let answer = "";
        for (let offset = 0; offset <= 7; offset += 1) {
          const value = offset === 7
            ? "#"
            : direction === "across"
              ? layout.rows[line][offset]
              : layout.rows[offset][line];
          if (value !== "#") {
            answer += value;
            continue;
          }
          if (!answer) continue;
          assert.ok(answer.length >= 2);
          assert.ok(data.wordBank[answer], `Missing source for ${answer}`);
          if (direction === "down" && answer === "RO") foundReadOnlyDownEntry = true;
          entryCount += 1;
          answer = "";
        }
      }
    }

    assert.ok(entryCount >= 14 && entryCount <= 20);
  });

  assert.equal(masks.size, layouts.length);
  assert.equal(foundReadOnlyDownEntry, true);
});

test("rejects unsupported methods and unknown paths", async () => {
  const methodResponse = await fetch(`${origin}/api/puzzle-data`, { method: "POST" });
  const pathResponse = await fetch(`${origin}/server.js`);
  assert.equal(methodResponse.status, 405);
  assert.equal(methodResponse.headers.get("allow"), "GET, HEAD");
  assert.equal(pathResponse.status, 404);
});

test("does not expose files through traversal-shaped paths", async () => {
  const responses = await Promise.all([
    fetch(`${origin}/../server.js`),
    fetch(`${origin}/%2e%2e/server.js`),
    fetch(`${origin}/api/../server.js`),
  ]);
  assert.deepEqual(responses.map((response) => response.status), [404, 404, 404]);
});

test("supports HEAD without returning a response body", async () => {
  const response = await fetch(`${origin}/styles.css`, { method: "HEAD" });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "");
});
