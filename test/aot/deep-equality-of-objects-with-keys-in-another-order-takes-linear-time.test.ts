// Deep equality of objects whose keys are in another order takes linear time in a compiled program.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
import { isDeepStrictEqual } from "node:util";
function measure(n, losesAKey) {
  const a = { v: 1 };
  for (let i = 0; i < n; i++) a["k" + i] = 1;
  const b = JSON.parse(JSON.stringify(a));
  delete a.k0;
  a.k0 = 1;
  if (losesAKey) { b.x = 1; delete b.x; }
  let best = Infinity;
  for (let turn = 0; turn < 3; turn++) {
    const start = performance.now();
    if (!isDeepStrictEqual(a, b)) throw new Error("not equal");
    best = Math.min(best, performance.now() - start);
  }
  b["k" + (n >> 1)] = 2;
  if (isDeepStrictEqual(a, b)) throw new Error("equal");
  return best;
}
console.log(JSON.stringify([false, true].map(losesAKey => measure(160000, losesAKey) / measure(10000, losesAKey))));
`;

test("deep equality of objects with keys in another order takes linear time", async () => {
  using folder = tempDir("aot-deep-equality", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const { stdout, exitCode } = await run([executable], cwd);
  expect(exitCode).toBe(0);
  // 16 times as many keys. Quadratic time would be 256 times as long.
  for (const ratio of JSON.parse(stdout)) expect(ratio).toBeLessThan(100);
}, 60_000);
