// bun scripts/check-alias-fuzz.ts <bun> <programs> [first seed]
// Runs test/cli/check/alias-order-fuzz.ts over many seeds against <bun> and prints the seeds where `bun check` reports
// something that `tsc --singleThreaded` doesn't. To see what a change to the order of the aliases does, run it with the
// build before and the build after, and compare the seeds.
import { resolve } from "node:path";
import { checkProgram } from "../test/cli/check/alias-order-fuzz";
import { tsc } from "../test/cli/check/differential";

const [bun, count = "100", first = "1"] = process.argv.slice(2);
if (!bun || !tsc) {
  console.error(
    bun ? "no native tsc for this platform" : "usage: bun scripts/check-alias-fuzz.ts <bun> <programs> [first seed]",
  );
  process.exit(1);
}
const target = Bun.which(bun) ?? resolve(bun);
const tally = { same: 0, different: 0, withSeveralAnswers: 0 };
const parallel = 8;
const end = Number(first) + Number(count);
for (let seed = Number(first); seed < end; seed += parallel) {
  const batch = [];
  for (let s = seed; s < Math.min(end, seed + parallel); s++) batch.push(checkProgram(target, s));
  for (const result of await Promise.all(batch)) {
    tally[result.same ? "same" : "different"]++;
    if (result.theirs.length > 1) tally.withSeveralAnswers++;
    if (!result.same) console.log(`seed ${result.seed}`);
  }
}
console.log(JSON.stringify({ programs: Number(count), firstSeed: Number(first), ...tally }));
