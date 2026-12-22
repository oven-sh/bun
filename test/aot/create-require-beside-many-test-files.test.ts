import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

// The call of the require() that createRequire() makes is compiled when most test files have been compiled and let go.
test("createRequire() in a CommonJS file beside many test files", async () => {
  const files: Record<string, string> = {
    "package.json": `{ "name": "p" }`,
    "part.cjs": `exports.part = "part";\n`,
    "asks.cjs": `const { createRequire } = require("node:module");
const load = createRequire(__filename);
exports.ask = () => load("./part.cjs").part;
`,
    "last.test.js": `import { expect, test } from "bun:test";
import { ask } from "./asks.cjs";
test("loads", () => {
  expect(ask()).toBe("part");
});
`,
  };
  for (let i = 0; i < 120; ++i) {
    files[`first-${i}.test.js`] = `import { expect, test } from "bun:test";
test("adds ${i}", () => {
  expect([${i}, 1].map(each => each + 1)).toEqual([${i + 1}, 2]);
});
`;
  }
  using dir = tempDir("aot-create-require-beside-many-test-files", files);
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir), bunEnv);
  expect(stderr).toContain(" 121 pass\n");
  expect(stderr).toContain(" 0 fail\n");
  expect(exitCode).toBe(0);
});
