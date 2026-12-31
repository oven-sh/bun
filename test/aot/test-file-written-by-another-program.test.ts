// The run is compiled from what the files held when it began. Another program writes over b.test.ts before the run comes to it, and nothing says so to the build: the new text uses a module loader that the run was compiled without.
import { expect } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "./harness/run";
import { test } from "./supported";

const writer = `const { readFileSync, writeFileSync } = require("fs"); writeFileSync("b.test.ts", readFileSync("b.test.ts", "utf8").replace("as compiled", "as written"));`;
const modules = { "dep.cjs": "exports.value = 1;\n" };
const first = `import { expect, test } from "bun:test";
test("first", () => {
  expect(Bun.spawnSync([process.execPath, "-e", ${JSON.stringify(writer)}], { cwd: import.meta.dir }).exitCode).toBe(0);
});
`;

test.concurrent.each([
  [
    "that requires a file",
    `import { expect, test } from "bun:test";\ntest("as compiled", () => expect(require("./dep.cjs").value).toBe(1));\n`,
  ],
  [
    "that is a CommonJS module",
    `const { expect, test } = require("bun:test");\nconst { value } = require("./dep.cjs");\ntest("as compiled", () => expect(value).toBe(1));\n`,
  ],
])("a test file %s and is written over says what is missing", async (_, second) => {
  using dir = tempDir("aot-test-file-written", { ...modules, "a.test.ts": first, "b.test.ts": second });
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir), bunEnv);
  expect(stderr).toContain("(pass) first");
  expect(stderr).not.toContain("internal AOT error");
  expect(stderr).toContain(
    "The module loader was not compiled into this test run. A file was written after the run was compiled",
  );
  expect(exitCode).toBe(1);
});

test.concurrent("a test file that needs nothing else runs as it was written", async () => {
  const second = `import { expect, test } from "bun:test";\ntest("as compiled", () => expect(1).toBe(1));\n`;
  using dir = tempDir("aot-test-file-written", { "a.test.ts": first, "b.test.ts": second });
  const { stderr, exitCode } = await run([bunExe(), "test", "--aot"], String(dir), bunEnv);
  expect(stderr).toContain("(pass) as written");
  expect(exitCode).toBe(0);
});
