import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "path";
import { raiseDefaultTimeout } from "./harness/default-timeout";
import { compileCommand } from "./harness/flags";
import { run } from "./harness/run";
import { test } from "./supported";

raiseDefaultTimeout(120_000);

// Compiled code alone starts inner.mjs: two files start it, and nobody asks the loader for it.
test.each([
  ["value", `Reflect.get(outer, "inn" + "er").value`],
  ["function", `Reflect.get(outer, "inn" + "er").answer()`],
])("a file runs although a %s that it exports was read through its namespace before", async (_, read) => {
  using dir = tempDir("namespace-read-before-its-file-ran", {
    "package.json": `{ "name": "namespace-read-before-its-file-ran" }`,
    "inner.mjs": `console.log("inner runs"); export const value = [1, 2].join(); export function answer() { return 42; }`,
    "other.mjs": `export * as inner from "./inner.mjs";`,
    "outer.mjs": `import { early } from "./cycle.mjs"; export const seen = early; export * as inner from "./inner.mjs";`,
    "cycle.mjs": `import * as outer from "./outer.mjs"; let early; try { early = ${read}; } catch (error) { early = error.name; } export { early };`,
    "main.mjs": `import * as outer from "./outer.mjs"; import * as other from "./other.mjs"; await 0; console.log(outer.seen, outer.inner.value, other.inner === outer.inner);`,
  });
  const cwd = String(dir);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const plain = await run([bunExe(), "main.mjs"], cwd, bunEnv);
  const build = await run([bunExe(), ...compileCommand, "main.mjs", "--outfile", executable], cwd, bunEnv);
  expect(build).toMatchObject({ exitCode: 0 });
  expect(await run([executable], cwd, bunEnv)).toEqual(plain);
  expect(plain).toMatchObject({ exitCode: 0, stderr: "" });
  expect(plain.stdout).toStartWith("inner runs\n");
});
