// Compares a program with itself under wrong profiles: bun test/chaos.ts <entry> <first seed> <count> [flags of cli.ts]
// If a seed changes the result, this finds the functions that have to be chaotic for that. See src/parts/chaos.ts.

import { readFileSync } from "node:fs";
import { build, firstDifference, run, scratch } from "./fuzzers/parts/batch";

const [entry, first, count, ...flags] = process.argv.slice(2);
using directory = scratch();
const [exe, profile, kept] = ["exe", "profile", "kept"].map(directory.file);

async function outcome(chaos: string, ...more: string[]) {
  process.env.BUN_STATIC_CHAOS = chaos;
  const error = await build(entry, exe, [...flags, ...more]);
  if (error && !chaos) throw new Error(error);
  return error || run([exe]).then(({ out, errors, code }) => `${code} ${code ? errors : ""}${out}`);
}
const expected = await outcome("", "--record", profile, "--keep", kept);
const source = readFileSync(`${kept}/program.js`, "utf8");

for (let seed = +first; seed < +first + +count; seed++) {
  const actual = await outcome(`${seed}`, "--profile", profile);
  if (actual === expected) continue;
  console.log(`seed ${seed}:\n${firstDifference(expected, actual)}`);
  /** Moves one end of the range towards the other for as long as the result differs. */
  async function narrow(bad: number, good: number, rangeOf: (end: number) => string) {
    while (Math.abs(good - bad) > 16) {
      const middle = (bad + good) >> 1;
      if ((await outcome(`${seed}:${rangeOf(middle)}`, "--profile", profile)) === expected) good = middle;
      else bad = middle;
    }
    return bad;
  }
  const to = await narrow(source.length, 0, end => `0-${end}`);
  const from = await narrow(0, to, start => `${start}-${to}`);
  console.log(`BUN_STATIC_CHAOS=${seed}:${from}-${to}\n${source.slice(from, from + 400)}`);
  if (to > from + 300) console.log(`...\n${source.slice(to - 100, to + 300)}`);
  process.exitCode = 1;
  break;
}
