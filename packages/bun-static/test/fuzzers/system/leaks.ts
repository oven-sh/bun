// bun leaks.ts <first seed> <count> <executable>...
// Repeats each case of a suite that run.ts has kept, and reports those that go on taking memory or descriptors.
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

const [first, count, ...programs] = process.argv.slice(2);
/** Of the heap, the process and the descriptors for each round, in the third that took the least. */
async function growth(program: string, seed: number, rounds: number) {
  const cwd = mkdtempSync(join(tmpdir(), "bun-static-leaks-"));
  const env = {
    PATH: "/usr/bin:/bin",
    PLAIN_BUN: process.execPath,
    SUITES: import.meta.dir,
    ROUNDS: `${rounds}`,
    BUN_STATIC_STATS: "1",
    BUN_ENABLE_CRASH_REPORTING: "0",
  };
  const errors = await Bun.spawn([program, `${seed}`, "1"], {
    cwd,
    env,
    stdout: "ignore",
    stderr: "pipe",
    timeout: 9000 + 100 * rounds,
    killSignal: 9,
  }).stderr.text();
  rmSync(cwd, { recursive: true, force: true });
  const [a, b, c] = [...errors.matchAll(/^sizes (.*)/gm)].map(line => line[1].split(" ").map(Number));
  // The engine frees things in its own time.
  if (!c || errors.includes("starting the engine")) return;
  return a.map((_, n) => Math.min(b[n] - a[n], c[n] - b[n]) / rounds);
}
const isLeak = (sizes?: number[]) => sizes && (sizes[0] > 100 || sizes[1] > 4000 || sizes[2] > 0.3);
const work = Array.from({ length: +count }, (_, n) => programs.map(program => [program, +first + n] as const))
  .flat()
  .values();
let measured = 0;
await Promise.all(
  Array.from({ length: 4 * availableParallelism() }, async () => {
    for (const [program, seed] of work) {
      let sizes = await growth(program, seed, 15);
      if (sizes) measured++;
      if (isLeak(sizes) && isLeak((sizes = await growth(program, seed, 700))))
        (console.log(program, seed, ...sizes!.map(Math.round)), (process.exitCode = 1));
    }
  }),
);
console.log(`${measured} cases measured`);
