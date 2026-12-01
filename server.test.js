const assert = require("node:assert/strict");
const { after, before, test } = require("node:test");
const { createServer } = require("./server");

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
  assert.match(await response.text(), /Daily computer science crossword/);
});

test("serves the finite puzzle source as JSON without caching", async () => {
  const response = await fetch(`${origin}/api/puzzle-data`);
  const data = await response.json();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(data.coreSets.length, 5);
  assert.equal(data.miniPairs.length, 5);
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
