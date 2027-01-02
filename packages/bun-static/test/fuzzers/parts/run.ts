// Compares random programs in parts with plain Bun: bun test/fuzzers/parts/run.ts <first seed> <count> [directory for findings]
// A seed is one program of some hundred cases, in one of the modes below, and takes about a minute of one core.
// If Node.js is on the path, what it does otherwise than Bun is not reported.
//
// JOBS: how many seeds run at once. MINUTES: when to stop. FLAGS: more options for each build. CLI: another compiler. MODE: one for all, as JSON.
// SLOWER: a factor for the time limits. ONLY: "programs", or a key of OTHERS. KEEP=1 keeps the programs. reduce.ts makes a finding small.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { compare, counts, type Mode } from "./batch";
import { fuzzCaches } from "./caches";
import { fuzzDeclarations } from "./declarations";
import { jumping } from "./flows";
import { guessing } from "./guesses";
import { aliasing, arithmetic, computing } from "./numbers";
import { nesting } from "./places";
import { generate } from "./programs";
import { stretching } from "./stretches";

const MODES: Mode[] = [
  { flags: ["--sealed"], profile: "fresh" },
  { flags: [] },
  { flags: ["--sealed", "--check"], profile: "fresh" },
  { flags: [], profile: "fresh" },
  { flags: ["--sealed"], profile: "saved", isMinified: true },
  { flags: ["--sealed"], profile: "fresh", isSloppy: true },
  { flags: ["--sealed", "--check"], profile: "stale" },
  { flags: ["--check"], isSloppy: true },
  { flags: ["--sealed", "--no-function-source"], profile: "fresh", isMinified: true, isPadded: true },
  { flags: ["--sealed"], profile: "recording" },
  { flags: ["--sealed"], profile: "fresh", isTiny: true },
  { flags: [], profile: "fresh", isTiny: true },
  { flags: ["--sealed", "--check"], profile: "fresh", isTiny: true },
  { flags: [], profile: "fresh", isTiny: true, isSloppy: true },
  { flags: ["--without", "closed"], isTiny: true, cases: 150 },
  { flags: ["--sealed"], profile: "fresh", from: "numbers" },
  { flags: [], from: "numbers" },
  { flags: ["--sealed"], profile: "fresh", from: "places" },
  { flags: ["--check"], from: "places" },
  { flags: [], profile: "fresh", from: "places", isSloppy: true },
  { flags: ["--without", "closed"], from: "places", cases: 100 },
  { flags: ["--sealed"], profile: "fresh", from: "guesses", cases: 1000 },
  { flags: ["--sealed", "--check"], profile: "fresh", from: "guesses" },
  { flags: ["--sealed", "--with", "records"], profile: "fresh" },
  { flags: ["--sealed", "--with", "records", "--check"], profile: "fresh" },
  { flags: [], profile: "fresh", from: "guesses", cases: 1000, isSloppy: true },
  { flags: ["--without", "closed"], from: "guesses", cases: 150 },
  { flags: ["--without", "inference,system", "--check"], isSloppy: true },
  { flags: ["--sealed"], profile: "fresh", from: "hunches" },
  { flags: [], from: "hunches" },
  { flags: ["--sealed"], profile: "fresh", from: "aliases" },
  { flags: [], from: "aliases" },
  { flags: ["--sealed"], profile: "fresh", from: "stretches", cases: 100 },
  { flags: ["--check"], profile: "fresh", from: "stretches", cases: 100, isSloppy: true },
  { flags: [], from: "stretches", cases: 100 },
  { flags: [], from: "flows", cases: 200 },
  { flags: ["--sealed", "--check"], profile: "fresh", from: "flows", cases: 200 },
];
const flagsFor = (seed: number, ...all: string[]) => all[seed % all.length].split(" ").filter(Boolean);
const OTHERS: Record<string, (seed: number) => Promise<{ seed: number | string; text: string }[]>> = {
  declarations: seed =>
    fuzzDeclarations(
      seed,
      flagsFor(
        seed,
        "--sealed",
        "--no-bundle",
        "--sealed --no-bundle --check",
        "--sealed --no-bundle",
        "--sealed --no-bundle --with records",
      ),
    ),
  caches: seed =>
    fuzzCaches(seed, flagsFor(seed, "--sealed", "", "--sealed", "--sealed --check", "--sealed"), seed % 7 > 0),
};
const SLOTS = MODES.length + Object.keys(OTHERS).length;
const [first, count] = process.argv.slice(2).map(Number);
const directory = process.argv[4] ?? mkdtempSync(join(tmpdir(), "bun-static-findings-"));
mkdirSync(directory, { recursive: true });
let failures = 0;

async function fuzz(seed: number) {
  const mode: Mode = process.env.MODE ? JSON.parse(process.env.MODE) : MODES[seed % SLOTS];
  const kind = process.env.MODE ?? process.env.ONLY ?? Object.keys(OTHERS)[(seed % SLOTS) - MODES.length];
  if (OTHERS[kind]) {
    for (const finding of await OTHERS[kind](seed).catch(error => [{ seed, text: error.message }])) {
      const file = join(directory, `${kind}-${finding.seed}.txt`);
      writeFileSync(file, finding.text);
      console.log(file);
      failures++;
    }
    return;
  }
  if (!mode) return;
  // A `with` becomes a use of `call` and of the iterator of arrays.
  const changes = mode.flags.includes("--sealed") ? 0 : mode.isSloppy ? 2 : 10;
  const length = (mode.cases ?? (mode.isTiny ? 1000 : 300)) / Math.sqrt(Number(process.env.SLOWER ?? 1));
  const plans = [-1, -1, changes ? Math.floor(seed / SLOTS) % changes : -1].map((change, n) => ({
    seed: n + 1,
    change,
  }));
  let cases = Array.from({ length }, (_, n) =>
    ({
      numbers: arithmetic,
      hunches: computing,
      aliases: aliasing,
      stretches: stretching,
      places: nesting,
      guesses: guessing,
      flows: jumping,
      programs: generate,
    })[mode.from ?? "programs"](seed * 1000 + n, mode),
  );
  // With inference, lists of arguments ignore changes to arrays, and a loop over one does not see its length being set.
  if (mode.flags.includes("closed")) plans[2].change = -1;
  if (mode.flags.includes("closed")) cases = cases.filter(c => !c.text.includes("list.length ="));
  let findings = await compare(cases, mode, plans);
  while (findings[0]?.kind === "build" && cases.length > 1) {
    const half = cases.splice(0, cases.length >> 1);
    const again = await compare(half, mode, plans);
    if (again[0]?.kind === "build") [cases, findings] = [half, again];
  }
  for (const finding of findings) {
    const c = cases.at(finding.index)!;
    const file = join(
      directory,
      `${finding.kind}-${c.seed}${finding.plan.change < 0 ? "" : "-c" + finding.plan.change}.json`,
    );
    writeFileSync(file, JSON.stringify({ ...finding, mode, case: c }));
    console.log(file, finding.kind === "differs" ? "" : finding.detail.slice(0, 150).replaceAll("\n", " "));
    failures++;
  }
}

const seeds = Array.from({ length: count }, (_, n) => first + n).values();
const work = async () => {
  for (const seed of seeds) if (!(performance.now() > 60e3 * Number(process.env.MINUTES))) await fuzz(seed);
};
await Promise.all(Array.from({ length: Number(process.env.JOBS ?? availableParallelism()) }, work));
console.log(`${failures} findings`, JSON.stringify(counts));
process.exit(failures ? 1 : 0);
