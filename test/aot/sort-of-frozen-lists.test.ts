import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const files = [
  [
    "freeze, ascending",
    "main.mjs",
    `const log = [];
for (const count of [2, 10, 64, 65, 200])
  for (const at of [1, count - 1]) {
    const list = Array.from({ length: count }, (_, i) => (i === at ? { valueOf() { log.push("value"); return 3; }, toString() { log.push("text"); return "3"; } } : (i * 7) % 11));
    Object.freeze(list);
    try {
      list.sort((a, b) => a - b);
      log.push("sorted");
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, at, log.length, log.splice(0).slice(-2).join());
  }
`,
  ],
  [
    "freeze, descending",
    "main.mjs",
    `const log = [];
for (const count of [2, 10, 64, 65, 200])
  for (const at of [1, count - 1]) {
    const list = Array.from({ length: count }, (_, i) => (i === at ? { valueOf() { log.push("value"); return 3; }, toString() { log.push("text"); return "3"; } } : (i * 7) % 11));
    Object.freeze(list);
    try {
      list.sort((a, b) => b - a);
      log.push("sorted");
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, at, log.length, log.splice(0).slice(-2).join());
  }
`,
  ],
  [
    "freeze, as text",
    "main.mjs",
    `const log = [];
for (const count of [2, 10, 64, 65, 200])
  for (const at of [1, count - 1]) {
    const list = Array.from({ length: count }, (_, i) => (i === at ? { valueOf() { log.push("value"); return 3; }, toString() { log.push("text"); return "3"; } } : (i * 7) % 11));
    Object.freeze(list);
    try {
      list.sort();
      log.push("sorted");
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, at, log.length, log.splice(0).slice(-2).join());
  }
`,
  ],
  [
    "seal, ascending",
    "main.mjs",
    `const log = [];
for (const count of [2, 10, 64, 65, 200])
  for (const at of [1, count - 1]) {
    const list = Array.from({ length: count }, (_, i) => (i === at ? { valueOf() { log.push("value"); return 3; }, toString() { log.push("text"); return "3"; } } : (i * 7) % 11));
    Object.seal(list);
    try {
      list.sort((a, b) => a - b);
      log.push("sorted");
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, at, log.length, log.splice(0).slice(-2).join());
  }
`,
  ],
  [
    "seal, descending",
    "main.mjs",
    `const log = [];
for (const count of [2, 10, 64, 65, 200])
  for (const at of [1, count - 1]) {
    const list = Array.from({ length: count }, (_, i) => (i === at ? { valueOf() { log.push("value"); return 3; }, toString() { log.push("text"); return "3"; } } : (i * 7) % 11));
    Object.seal(list);
    try {
      list.sort((a, b) => b - a);
      log.push("sorted");
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, at, log.length, log.splice(0).slice(-2).join());
  }
`,
  ],
  [
    "seal, as text",
    "main.mjs",
    `const log = [];
for (const count of [2, 10, 64, 65, 200])
  for (const at of [1, count - 1]) {
    const list = Array.from({ length: count }, (_, i) => (i === at ? { valueOf() { log.push("value"); return 3; }, toString() { log.push("text"); return "3"; } } : (i * 7) % 11));
    Object.seal(list);
    try {
      list.sort();
      log.push("sorted");
    } catch (error) {
      log.push(error.name);
    }
    console.log(count, at, log.length, log.splice(0).slice(-2).join());
  }
`,
  ],
];

test.concurrent.each(files)("sort() of a frozen list: %s", async (_, file, text) => {
  using dir = tempDir("aot-sort-of-frozen-lists", { [file]: text });
  const directory = String(dir);
  const env = { ...bunEnv, NO_COLOR: "1" };
  const built = await run(
    [bunExe(), "build", "--compile", "--aot", "--format=esm", file, "--outfile", "program"],
    directory,
    env,
  );
  expect(built).toMatchObject({ exitCode: 0 });
  const [plain, compiled] = await Promise.all([
    run([bunExe(), file], directory, env),
    run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
  ]);
  expect(plain).toMatchObject({ exitCode: 0 });
  expect(compiled).toEqual({ stdout: plain.stdout, stderr: plain.stderr, exitCode: 0 });
});
