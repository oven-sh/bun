// Runs the same cases of trace.mjs in two builds of Bun, and reports where they differ.
//
//   bun scripts/webcrypto-fuzz/compare.mjs <reference bun> <other bun> [cases] [first seed]
import { availableParallelism } from "node:os";
import { join } from "node:path";

const [reference, other, cases = 100_000, first = 0] = process.argv.slice(2);
if (!other) throw new Error("usage: compare.mjs <reference bun> <other bun> [cases] [first seed]");

const jobs = Math.ceil(availableParallelism() / 2);
const batch = Math.min(10_000, Math.ceil(cases / jobs));
const end = Number(first) + Number(cases);
const tally = {};
let next = Number(first);
let differences = 0;
if (!(next < end)) throw new Error(`nothing to run for "${cases}" cases from seed "${first}": give plain numbers`);

async function trace(bun, seed, count) {
  const child = Bun.spawn([bun, join(import.meta.dirname, "trace.mjs"), `${seed}`, `${count}`], {
    env: { ...process.env, BUN_DEBUG_QUIET_LOGS: "1", NODE_NO_WARNINGS: "1" },
    stderr: "inherit",
  });
  const [output, exitCode] = await Promise.all([child.stdout.text(), child.exited]);
  const lines = output.split("\n").slice(0, -1);
  if (exitCode !== 0 || lines.length !== count)
    throw new Error(`${bun} ended with ${child.signalCode ?? exitCode} at seed ${seed + lines.length}`);
  return lines;
}

async function work() {
  while (next < end) {
    const [seed, count] = [next, Math.min(batch, end - next)];
    next += count;
    const [expected, actual] = await Promise.all([reference, other].map(bun => trace(bun, seed, count)));
    for (const [index, line] of expected.entries()) {
      const [, operation, outcome] = line.split(" ", 3);
      (tally[operation] ??= { ok: 0, failed: 0 })[outcome]++;
      if (line === actual[index] || differences++ >= 20) continue;
      let at = 0;
      while (line[at] === actual[index][at]) at++;
      const around = text => text.slice(Math.max(0, at - 150), at + 200);
      console.log(`seed ${seed + index}, ${operation}\n- ${around(line)}\n+ ${around(actual[index])}`);
    }
  }
}

await Promise.all(Array.from({ length: jobs }, work));
console.table(tally);
console.log(`${cases} cases, ${differences} differences`);
process.exitCode = differences ? 1 : 0;
