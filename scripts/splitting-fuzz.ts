// bun scripts/splitting-fuzz.ts <bun> <graphs> [first seed] [imports]
// Runs test/bundler/splitting-fuzz.ts over many seeds against <bun> and prints the seeds where chunk folding made a
// bundle worse than the unfolded one (rerun a seed with `<graphs>` = 1 to look at it).
// With `imports`: prints the seeds where a bundle prints something else without its redundant bare imports, for
// --target=bun and --target=node.
import { resolve } from "node:path";
import { checkGraph, checkRedundantImports } from "../test/bundler/splitting-fuzz";

const words = process.argv.slice(2);
const mode = words.at(-1) === "imports" ? words.pop() : undefined;
const [bun, count = "100", first = "1", ...rest] = words;
if (!bun || rest.length || !/^\d+$/.test(count) || !/^\d+$/.test(first)) {
  console.error("usage: bun scripts/splitting-fuzz.ts <bun> <graphs> [first seed] [imports]");
  process.exit(1);
}
const target = Bun.which(bun) ?? resolve(bun);
if (mode === "imports") {
  const tally = { ok: 0, skipped: 0, differs: 0, shorter: 0, dropped: 0 };
  const end = Number(first) + Number(count);
  for (let seed = Number(first); seed < end; seed += 4) {
    const batch = [];
    for (let s = seed; s < Math.min(end, seed + 4); s++) {
      // For Bun a build with a require() keeps every import: one graph in four says that it still builds and runs.
      batch.push(checkRedundantImports(target, s, "bun", s % 4 === 0), checkRedundantImports(target, s, "node"));
    }
    for (const [index, result] of (await Promise.all(batch)).entries()) {
      tally[result.status]++;
      tally.dropped += result.dropped;
      if (result.dropped) tally.shorter++;
      if (result.status !== "ok") {
        const runtime = index % 2 ? "node" : "bun";
        console.log(
          `seed ${result.seed} (${runtime}) ${result.status}:\n  ` + result.problems.slice(0, 6).join("\n  "),
        );
      }
    }
  }
  console.log(JSON.stringify({ graphs: Number(count), firstSeed: Number(first), ...tally }));
  if (tally.shorter === 0 && Number(count) >= 200 && tally.skipped < 2 * Number(count)) {
    console.error("no bundle got shorter: does <bun> read dropRedundantImportsForTesting (--expose-internals gate)?");
    process.exit(1);
  }
  // Every graph of this check builds and runs: one that does not has not been compared.
  process.exit(tally.differs || tally.skipped ? 1 : 0);
}
const tally = { ok: 0, skipped: 0, worse: 0, folded: 0 };
const parallel = 8;
const end = Number(first) + Number(count);
for (let seed = Number(first); seed < end; seed += parallel) {
  const batch = [];
  for (let s = seed; s < Math.min(end, seed + parallel); s++) batch.push(checkGraph(target, s));
  for (const result of await Promise.all(batch)) {
    tally[result.status]++;
    if (result.folded) tally.folded++;
    if (result.status !== "ok")
      console.log(`seed ${result.seed} ${result.status}:\n  ` + result.problems.slice(0, 6).join("\n  "));
  }
}
console.log(JSON.stringify({ graphs: Number(count), firstSeed: Number(first), ...tally }));
// Folding changes about one graph in sixteen.
if (tally.folded === 0 && Number(count) >= 200 && tally.skipped < Number(count)) {
  console.error("folding changed no bundle: does <bun> read foldChunksForTesting (--expose-internals gate)?");
  process.exit(1);
}
