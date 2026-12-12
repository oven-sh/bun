// Async generators that await each other go as deep in a compiled program as under plain Bun, at their start and behind a yield.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
async function* count(n) {
  if (!n) { yield 0; yield 1; return; }
  await null;
  const below = count(n - 1);
  yield (await below.next()).value + 1;
  await null;
  yield (await below.next()).value + 1;
}
const all = count(40000);
console.log((await all.next()).value);
console.log((await all.next()).value);
`;

test("a deep chain of async generators goes on behind a yield", async () => {
  using folder = tempDir("aot-deep-async-generators", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const { stdout, stderr, exitCode } = await run([executable], cwd);
  expect({ stdout, stderr, exitCode }).toEqual({ stdout: "40000\n40001\n", stderr: "", exitCode: 0 });
});
