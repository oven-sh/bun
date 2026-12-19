// node-test.test.ts runs this with `--timeout 60000`: a hook that blocks the event loop past
// its own timeout still passes, as in Node, and what it waits for is not killed.
const { spawnSync } = require("node:child_process");
const { before, test } = require("node:test");

let child;
before(
  () => {
    child = spawnSync(process.execPath, ["-e", "Bun.sleepSync(300)"]);
  },
  { timeout: 1 },
);

test("the child ended by itself", t => {
  t.assert.strictEqual(child.status, 0);
});
