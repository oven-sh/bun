// Compares how `bun lint` and oxlint fix the files in fixes.ts, with each set of fix flags.
//
//   BUN_LINT="bun lint" OXLINT_BIN=<oxlint 1.87> OXLINT_TSGOLINT_PATHS=<tsgolint 7.0.2003>:<tsgolint 7.1.2000> bun compare-fixes.ts [--record]
//
// Without OXLINT_BIN, oxlint's output is read from fixes.expected.json, which `--record` writes. oxlint fixes a case
// with tsgolint 7.0.2003, or with the case's `tsgolint`.

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cases, directoryOf, filesOf, flagSets, versionOf, withoutHeldBack, type Case } from "./fixes.ts";
import { tsgolintEnv } from "./projects.ts";

const [ours, ...oursArgs] = (process.env.BUN_LINT ?? "bun lint").split(" ");
const oxlint = process.env.OXLINT_BIN;
const record = process.argv.includes("--record");
const expectedPath = join(import.meta.dir, "fixes.expected.json");

type Texts = Record<string, Record<string, string>>;

/** Returns the text of the file of each case that `include` accepts, after a run with each set of flags. */
function run(command: string, before: string[], include = (_: Case) => true, env = process.env): Texts {
  const texts: Texts = {};
  for (const [name, flags] of Object.entries(flagSets)) {
    for (const typed of [false, true]) {
      const cwd = mkdtempSync(join(tmpdir(), "oxlint-fixes-"));
      try {
        writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify({ categories: { correctness: "off" } }));
        const some = cases
          .map((it, index) => ({ it, directory: directoryOf(index) }))
          .filter(({ it }) => !!it.typed === typed && include(it));
        for (const { it, directory } of some) {
          for (const [path, text] of Object.entries(filesOf(it))) {
            mkdirSync(dirname(join(cwd, directory, path)), { recursive: true });
            writeFileSync(join(cwd, directory, path), text);
          }
        }
        spawnSync(command, [...before, ...flags, ...(typed ? ["--type-aware"] : []), "."], {
          cwd,
          env,
          encoding: "utf8",
        });
        for (const { it, directory } of some)
          (texts[directory] ??= {})[name] = readFileSync(join(cwd, directory, it.file), "utf8");
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    }
  }
  return texts;
}

/** One run of oxlint for each tsgolint that a case is recorded with. The result is in the order of one run. */
function runOxlint(command: string): Texts {
  const texts: Texts = {};
  for (const version of new Set(cases.map(versionOf))) {
    const env = tsgolintEnv(version);
    Object.assign(
      texts,
      run(command, [], it => versionOf(it) === version, env),
    );
  }
  const directories = [false, true].flatMap(typed =>
    cases.flatMap((it, index) => (!!it.typed === typed ? [directoryOf(index)] : [])),
  );
  return Object.fromEntries(directories.map(it => [it, texts[it]]));
}

const expected: Texts = oxlint ? runOxlint(oxlint) : JSON.parse(readFileSync(expectedPath, "utf8"));
cases.forEach((it, index) => {
  if (record && oxlint) return;
  const texts = expected[directoryOf(index)];
  texts.fix = withoutHeldBack(it, texts.fix);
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
