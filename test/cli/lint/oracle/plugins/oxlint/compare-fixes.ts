// Compares how `bun lint` and oxlint fix the files in fixes.ts, with each set of fix flags.
//
//   BUN_LINT="bun lint" OXLINT_BIN=<oxlint 1.87> OXLINT_TSGOLINT_PATH=<tsgolint 7.0.2003> bun compare-fixes.ts [--record]
//
// Without OXLINT_BIN, oxlint's output is read from fixes.expected.json, which `--record` writes.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Flags, cases, directoryOf, filesOf, flagSets, writtenWith } from "./fixes.ts";

const [ours, ...oursArgs] = (process.env.BUN_LINT ?? "bun lint").split(" ");
const oxlint = process.env.OXLINT_BIN;
const record = process.argv.includes("--record");
const expectedPath = join(import.meta.dir, "fixes.expected.json");

type Texts = Record<string, Record<string, string>>;

/** Returns each file's text after a run with each set of flags. */
function run(command: string, before: string[]): Texts {
  const texts: Texts = {};
  for (const [name, flags] of Object.entries(flagSets)) {
    for (const typed of [false, true]) {
      const cwd = mkdtempSync(join(tmpdir(), "oxlint-fixes-"));
      try {
        writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify({ categories: { correctness: "off" } }));
        const some = cases
          .map((it, index) => ({ it, directory: directoryOf(index) }))
          .filter(({ it }) => !!it.typed === typed);
        for (const { it, directory } of some) {
          for (const [path, text] of Object.entries(filesOf(it))) {
            mkdirSync(dirname(join(cwd, directory, path)), { recursive: true });
            writeFileSync(join(cwd, directory, path), text);
          }
        }
        spawnSync(command, [...before, ...flags, ...(typed ? ["--type-aware"] : []), "."], { cwd, encoding: "utf8" });
        for (const { it, directory } of some)
          (texts[directory] ??= {})[name] = readFileSync(join(cwd, directory, it.file), "utf8");
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    }
  }
  return texts;
}

const expected: Texts = oxlint ? run(oxlint, []) : JSON.parse(readFileSync(expectedPath, "utf8"));
cases.forEach((it, index) => {
  if (record && oxlint) return;
  const directory = directoryOf(index);
  const byOxlint = expected[directory] as Record<Flags, string>;
  expected[directory] = Object.fromEntries(
    (Object.keys(byOxlint) as Flags[]).map(flags => [flags, writtenWith(flags, it, byOxlint)]),
  );
});
const actual = run(ours, oursArgs);
let differ = 0;
for (const [directory, texts] of Object.entries(expected)) {
  const differing = Object.keys(texts).filter(flags => actual[directory][flags] !== texts[flags]);
  if (differing.length > 0) differ++;
  for (const flags of differing) {
    console.log(`${directory} ${flagSets[flags as keyof typeof flagSets].join(" ")}`);
    console.log(`  oxlint: ${JSON.stringify(texts[flags])}\n  ours:   ${JSON.stringify(actual[directory][flags])}`);
  }
}
console.log(`${cases.length} cases, ${differ} differ`);
if (record && oxlint) writeFileSync(expectedPath, JSON.stringify(expected, null, 1) + "\n");
process.exit(differ > 0 ? 1 : 0);
