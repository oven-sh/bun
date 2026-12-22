// Runs the tests of Bun's and Node's APIs as programs in parts, and says which pass with and without the engine. Needs bwrap.
// usage: bun test/conformance/run.ts <directory> <family or pattern>... [--base <checkout> --base-bun <executable>]
//   [--aot] [--started] [--sharing] [--no-children] [--no-sandbox] [--why] [--only <pattern>] [--sample <tests in a file>] [--shard 1/4] [--cache <directory>]
//
// With a base, only what has become worse is listed. The results of that and of plain Bun are kept in the cache.
// --started starts the engine first. --why finds what starts it. --only prints the output of the tests with such a name.
// --aot builds with bun compile instead, to show which failures are not this package's. FLAGS=--no-aot then only bundles.
// A test that loads code from disk would leave some modules to the engine. They stay static, to be tested, unless --sharing is given.
// --no-sandbox needs no bwrap. It is only for tests that start no process, take no fixed port and write to temporary directories.

import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { filesOf } from "./families";
import { Copies, TESTS, type Program } from "./prepare";
import { childrenOf, findReference, forEach, hashOf, type Reference, type Test } from "./reference";
import { SANDBOX } from "./sandbox";
import { AOT, batchesOf, Executables, Tree, type Outcome } from "./tree";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "base": { type: "string" },
    "base-bun": { type: "string" },
    "aot": { type: "boolean" },
    "started": { type: "boolean" },
    "sharing": { type: "boolean" },
    "no-children": { type: "boolean" },
    "no-sandbox": { type: "boolean" },
    "why": { type: "boolean" },
    "only": { type: "string" },
    "sample": { type: "string" },
    "shard": { type: "string", default: "1/1" },
    "cache": { type: "string" },
  },
});
SANDBOX.isOn = !options["no-sandbox"];
const directory = resolve(positionals.shift()!);
const cache = options.cache ?? directory;
const suffix = options.started ? "-started" : "";
const fileIn = (directory: string, kind: string, key: string) => join(directory, kind, `${key}.json`);
const labelOf = ({ test = "", children }: Test) => (children ? `${test}+children` : test);

mkdirSync(directory, { recursive: true });
const scratch = mkdtempSync(join(directory, "scratch-"));
const copies = new Copies(join(scratch, "test"), options.aot);
const more = process.env.FLAGS?.split(" ") ?? [];
const flags = [options.sharing ? "--without=inference" : "--without=inference,sharing", ...more];
const plain = new Tree(join(scratch, "plain"), resolve(options["base-bun"] ?? process.execPath));
const own = options.aot
  ? new Tree(join(scratch, "own"), process.execPath, AOT, more)
  : new Tree(join(scratch, "own"), process.execPath, join(import.meta.dir, "../.."), flags);
const base =
  options.base && new Tree(join(scratch, "base"), plain.bun, resolve(options.base, "packages/bun-static"), flags);

const references = new Map<Program, Reference>();
const [shard, shards] = options.shard.split("/").map(Number);
const programs = filesOf(positionals)
  .filter((_, n) => n % shards === shard - 1)
  .map(file => copies.ofFile(join(TESTS, file)));
await forEach(programs, 2 * navigator.hardwareConcurrency, async program => {
  const path = fileIn(cache, "plain", program.key);
  if (!existsSync(path)) await Bun.write(path, JSON.stringify(await findReference(program, plain, copies)));
  const reference: Reference = await Bun.file(path).json();
  reference.tests = reference.tests
    .filter(test => !(test.children && options["no-children"]))
    .filter(test => RegExp(options.only ?? "").test(`${labelOf(test)} ${test.name}`))
    .sort((a, b) => Bun.hash.crc32(labelOf(a)) - Bun.hash.crc32(labelOf(b)))
    .slice(0, Number(options.sample ?? Infinity));
  if (reference.tests.length) references.set(program, reference);
});

interface Result extends Outcome {
  /** What has started the engine. */
  why?: string;
  /** How it is worse than in the base. */
  regression?: string;
}
async function attempt(executables: Executables, program: Program, test: Test, patience: number): Promise<Result> {
  const limit = patience + 5 * test.ms;
  const details = await executables.run(program, { ...test, limit, startsEngine: options.started });
  let { error, engine, ms, name = test.name } = details;
  if (name !== test.name && !test.isRenamed) error ??= "the file has declared other tests";
  if (hashOf(details) !== test.snapshots) error ??= `other snapshots: ${details.snapshots?.join(" ").slice(0, 400)}`;
  if (options.only !== undefined) console.log(details.output.slice(0, 20_000));
  return { error, engine, ms };
}
async function causeOf(executables: Executables, program: Program, test: Test) {
  const { output } = await executables.run(program, { ...test, limit: 1000 + test.ms, stats: "requests" });
  const callers = /callers:.*/.exec(output)?.[0].slice(0, 400);
  // The others come with any start.
  const requests =
    output
      .match(
        /^request: (?![A-Z]|\w+Ticks|joinLoop|startTimer|change|environment|set <process> argv|original process.on|call <on> <process>|.*removeAllListeners).*/gm,
      )
      ?.slice(0, 6) ?? [];
  return [callers, ...requests].join("\n");
}

/** Each is given an outcome, and that of the base. */
const REGRESSIONS: Record<string, (now: Outcome, before: Outcome) => boolean> = {
  "fails": now => !!now.error,
  "starts the engine": now => !!now.engine,
  "is far slower": (now, before) => now.ms > 4 * before.ms + 1500,
};
/** Runs both in turn, so that neither the machine nor its load is to blame. Returns how often it showed. */
async function confirm(shows: (outcome: Outcome) => boolean, run: (isBase: boolean) => Promise<Outcome>) {
  let [count, rounds] = [0, 0];
  for (; rounds < (count === rounds ? 3 : count ? 12 : 4); rounds++) {
    const [now, before] = await Promise.all([run(false), run(true)]);
    if (before.error || shows(before)) return;
    count += +shows(now);
  }
  if (count >= 3) return count === rounds ? "" : ` in ${count} of ${rounds} runs`;
}

/** Past this many in a file, regressions are counted, but neither confirmed nor listed. */
const MAX_LISTED = 12;
const counts = new Map(["pass without the engine", "pass with it", "fail"].map(what => [what, { now: 0, before: 0 }]));
const countOf = ({ error, engine }: Outcome) => [...counts.values()][error ? 2 : engine ? 1 : 0];
let [done, regressions, mended] = [0, 0, 0];

async function check(program: Program, ours: Executables, theirs?: Executables) {
  const path = fileIn(cache, `base${suffix}`, program.key);
  const known: Record<string, Outcome> = theirs && existsSync(path) ? await Bun.file(path).json() : {};
  const results: Record<string, Result> = {};
  let [listed, timeouts, causes, isChanged] = [0, 0, 0, false];
  await forEach(references.get(program)!.tests, navigator.hardwareConcurrency, async test => {
    const label = labelOf(test);
    function list(what: string, { error = "" }: Outcome) {
      const line = `${what}: ${program.key} ${label} ${test.name}`.replace(/\p{C}/gu, " ");
      if (listed++ < MAX_LISTED) console.log(line + (error && `\n    ${error.replace(/\p{C}/gu, " ")}`));
    }
    const patience = timeouts > MAX_LISTED || known[label]?.error === "timed out" ? 2000 : 10_000;
    async function bestOfTwo(executables: Executables) {
      const first = await attempt(executables, program, test, patience);
      return first.error ? attempt(executables, program, test, patience) : first;
    }
    if (theirs && !known[label]) [known[label], isChanged] = [await bestOfTwo(theirs), true];
    const before: Outcome | undefined = known[label];
    const now = (results[label] = await (before
      ? attempt(ours, program, test, patience + before.ms)
      : bestOfTwo(ours)));
    if (now.error === "timed out") timeouts++;
    if (options.why && now.engine && !test.children && causes++ < 100) now.why = await causeOf(ours, program, test);
    countOf(now).now++;
    done++;
    if (!before) return now.error && list("fails", now);
    countOf(before).before++;
    if (before.error) return (mended += +!now.error);
    const found = Object.entries(REGRESSIONS).find(([, shows]) => shows(now, before) && !shows(before, before));
    if (!found) return;
    const [what, shows] = found;
    const again = (isBase: boolean) => attempt(isBase ? theirs! : ours, program, test, 10_000 + 5 * before.ms);
    const isTrusted = listed >= MAX_LISTED || options.only !== undefined;
    const howOften = isTrusted ? "" : await confirm(outcome => shows(outcome, before), again);
    if (howOften === undefined) return /^exit code 13[2-69]|fatal:|panic/.test(now.error!) && list("crashed once", now);
    regressions++;
    now.regression = what + howOften;
    list(what.endsWith("slower") ? `${now.regression} (${now.ms} for ${before.ms} ms)` : now.regression, now);
  });
  if (listed > MAX_LISTED) console.log(`and ${listed - MAX_LISTED} more in ${program.key}`);
  if (isChanged) await Bun.write(path, JSON.stringify(known));
  await Bun.write(fileIn(directory, `own${suffix}`, program.key), JSON.stringify(results));
}

const { alone = [], shared = [] } = Object.groupBy(
  programs.filter(program => references.has(program)),
  ({ key }) => (key.includes(".test.") ? "alone" : "shared"),
);
const testsOf = (some: Program[]) => some.flatMap(program => references.get(program)!.tests);
const timeOf = (batch: Program[]) => testsOf(batch).reduce((ms, test) => ms + test.ms, 0);
const batches = [...batchesOf(shared), ...alone.map(program => [program])].sort((a, b) => timeOf(b) - timeOf(a));
const total = testsOf(batches.flat()).length;
console.log(`${total} tests in ${batches.flat().length} files pass under plain Bun`);
if (!total) process.exit(2);
setInterval(() => console.error(`(${done} of ${total})`), 120_000).unref();
await forEach(batches, navigator.hardwareConcurrency + 4, async batch => {
  const children = [...new Set(batch.flatMap(program => childrenOf(references.get(program)!, copies)))];
  using ours = new Executables(own, batch, children);
  using theirs = base ? new Executables(base, batch, children) : undefined;
  await Promise.all(batch.map(program => check(program, ours, theirs)));
});
if (!process.env.KEEP) rmSync(scratch, { recursive: true });

console.log(
  Array.from(counts, ([what, { now, before }]) => `${now} ${what}${base ? ` (base ${before})` : ""}`).join(", "),
);
if (base) console.log(`${regressions} regressions, ${mended} mended`);
process.exit(+!!regressions);
