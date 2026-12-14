// Deep equality of objects whose keys are in another order takes linear time in a compiled program.
// Runs alone: it judges by the time of comparisons that take milliseconds.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

const program = `
import { isDeepStrictEqual } from "node:util";
function time(a, b) {
  const start = performance.now();
  if (!isDeepStrictEqual(a, b)) throw new Error("not equal");
  return performance.now() - start;
}
function compare(losesAKey) {
  const n = 40000;
  const a = { v: 1 };
  for (let i = 0; i < n; i++) a["k" + i] = 1;
  const inAnotherOrder = JSON.parse(JSON.stringify(a));
  delete a.k0;
  a.k0 = 1;
  const inTheSameOrder = JSON.parse(JSON.stringify(a));
  if (losesAKey) {
    for (const b of [inAnotherOrder, inTheSameOrder]) {
      b.x = 1;
      delete b.x;
    }
  }
  let same = Infinity;
  let another = Infinity;
  for (let turn = 0; turn < 5; turn++) {
    same = Math.min(same, time(a, inTheSameOrder));
    another = Math.min(another, time(a, inAnotherOrder));
  }
  inAnotherOrder["k" + (n >> 1)] = 2;
  if (isDeepStrictEqual(a, inAnotherOrder)) throw new Error("equal");
  return another / same;
}
console.log(JSON.stringify([false, true].map(compare)));
`;

test("deep equality of objects with keys in another order takes linear time", async () => {
  using folder = tempDir("aot-deep-equality", { "app.mjs": program });
  const cwd = String(folder);
  const executable = join(cwd, isWindows ? "app.exe" : "app");
  const built = await run([bunExe(), "build", "--compile", "--aot", "app.mjs", "--outfile", executable], cwd, bunEnv);
  expect({ stderr: built.stderr, exitCode: built.exitCode }).toMatchObject({ exitCode: 0 });
  const { stdout, exitCode } = await run([executable], cwd);
  expect(exitCode).toBe(0);
  // Beside as many keys in the same order, so that the speed of the machine does not matter. Quadratic time is more than
  // 100 times as long, and linear time twice.
  for (const ratio of JSON.parse(stdout)) expect(ratio).toBeLessThan(20);
}, 60_000);
