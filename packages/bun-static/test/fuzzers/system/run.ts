// Compares the system library and the host APIs with plain Bun. It only uses a temporary directory and the loopback.
//
//   bun test/fuzzers/system/run.ts <first seed> <count> [suite...]
//
// A seed is a batch of 10 to 200 cases for each suite and mode. A difference is reduced, and counts if it recurs and Bun never shows it.
// MODES picks among parts, check, sealed and open. KEEP names a directory for the executables, and REUSE=1 takes those in it. SECONDS_LIMIT ends the run.
// TAME=1 takes only the seeds with ordinary arguments and a process for each case.
// WORDING=1 also compares messages. KNOWN=1 also reports what known.ts lists. CASE=<number>[/<skipped steps>] prints one case.

import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { KNOWN } from "./known";

/** The cases in a batch, and whether an inferred program has static code for the suite. */
const SUITES: Record<string, [cases: number, isInferred?: boolean]> = {
  files: [100, true],
  paths: [200, true],
  events: [200, true],
  timers: [40, true],
  streams: [200, true],
  zlib: [50, true],
  crypto: [100, true],
  utilities: [200, true],
  closed: [100, true],
  endings: [10, true],
  web: [200],
  bodies: [200],
  clients: [50],
  servers: [25],
  sockets: [20],
  websockets: [20],
  children: [25],
  watchers: [10],
  flows: [50],
  natives: [100],
  proxies: [50],
  terminals: [5],
  shortage: [15],
  holds: [10],
  litter: [5],
  members: [100],
  bulk: [5],
  crowds: [10],
  framing: [100],
};
const PARTS = ["--without", "inference"];
const FLAGS: Record<string, string[]> = {
  parts: PARTS,
  check: [...PARTS, "--check"],
  sealed: [...PARTS, "--sealed"],
  open: ["--without", "parts"],
  opencheck: ["--without", "parts", "--check"],
};

const { env } = process;
const [first, count] = process.argv.slice(2).map(Number);
const suites = process.argv.length > 4 ? process.argv.slice(4) : Object.keys(SUITES);
const modesOf = (suite: string) =>
  (env.MODES?.split(",") ?? Object.keys(FLAGS)).filter(mode => !mode.startsWith("open") || SUITES[suite][1]);
const scratch = mkdtempSync(join(tmpdir(), "bun-static-fuzz-"));
const home = env.KEEP ?? scratch;
mkdirSync(home, { recursive: true });
const sourceOf = (suite: string) => join(import.meta.dir, `${suite}.js`);
const remove = (path: string) =>
  Bun.spawn(["sh", "-c", 'rm -rf "$0" || { chmod -R u+rwx "$0"; rm -rf "$0"; }', path], { stderr: "ignore" }).exited;
async function inParallel<T>(items: Iterator<T> & Iterable<T>, width: number, f: (item: T) => Promise<unknown>) {
  await Promise.all(
    Array.from({ length: width }, async () => {
      for (const item of items) await f(item);
    }),
  );
}

async function execute(suite: string, mode: string, from: number, cases: number, skips: number[] = []) {
  const cwd = mkdtempSync(join(scratch, "run-"));
  const command =
    mode === "bun"
      ? [process.execPath, sourceOf(suite)]
      : [...(env.PREFIX?.split(" ") ?? []), join(home, `${suite}-${mode}`)];
  const passed = Object.entries(env).filter(([name]) => /^(BUN_STATIC_|[A-Z]*SAN_|PATIENCE)/.test(name));
  const proc = Bun.spawn([...command, `${from}`, `${cases}`, skips.join()], {
    cwd,
    env: {
      PATH: "/usr/bin:/bin",
      HOME: cwd,
      TMPDIR: cwd,
      PLAIN_BUN: process.execPath,
      SUITES: import.meta.dir,
      BUN_ENABLE_CRASH_REPORTING: "0",
      BUN_STATIC_STATS: "1",
      ...Object.fromEntries(passed),
    },
    stderr: "pipe",
    timeout: Math.min((cases > 1 ? 30 : 4) * +(env.PATIENCE ?? 4000), 300e3),
    killSignal: "SIGKILL",
  });
  const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  await remove(cwd);
  const results = new Map<number, { steps: number; lines: string[] }>();
  for (const line of stdout.split("\n"))
    if (/^\[-?\d+,\d+,\[.*\]\]$/s.test(line)) {
      const [seed, steps, lines] = JSON.parse(line);
      results.set(seed, { steps, lines });
    }
  const descriptors = results.get(-1)?.steps ?? 0;
  if (!results.delete(-1) || code)
    results.set(from + Math.min(results.size, cases - 1), {
      steps: 80,
      lines: [`DIED ${code} ${stderr.replace(/^(collections|.*starting the engine).*\n/gm, "").slice(0, 1500)}`],
    });
  return { results, descriptors, usedEngine: stderr.includes("starting the engine") };
}
async function build([suite, mode]: string[]) {
  const output = join(home, `${suite}-${mode}`);
  if (env.REUSE && existsSync(output)) return;
  async function compile(...more: string[]) {
    const cli = env.COMPILER?.split(" ") ?? [process.execPath, join(import.meta.dir, "../../../cli.ts")];

    const result = await Bun.$`BUN_STATIC_VERIFY=1 ${cli} ${sourceOf(suite)} -o ${output} ${FLAGS[mode]}  ${more}`
      .nothrow()
      .quiet();
    if (result.exitCode)
      throw new Error(`${suite} does not build as ${mode}: ${result.stderr.toString().slice(0, 1500)}`);
    if (suite === "closed" && mode.startsWith("open") && /\bopen\b/.test(result.text().replace(output, "")))
      throw new Error(result.text());
  }
  if (mode !== "sealed") return compile();
  const profile = join(scratch, `${suite}.profile`);
  await compile("--record", profile);
  await execute(suite, mode, 2e9, SUITES[suite][0]);
  await compile("--profile", profile);
}

const plain = (line = "END") => (env.WORDING ? line : line.replace(/⟦.*?⟧/gs, ""));
const whole = (lines: string[]) => lines.map(plain).join("\n");
function differenceOf(suite: string, mode: string, seed: number, expected: string[], actual: string[]) {
  if (expected[0]?.startsWith("DIED")) return;
  for (let at = 0; at < Math.max(expected.length, actual.length); at++) {
    const [ours, theirs] = [plain(actual[at]), plain(expected[at])];
    if (theirs.startsWith("TIMEOUT")) return;
    if (ours === theirs) continue;
    const known =
      !env.KNOWN &&
      !/^(DIED|TIMEOUT)/.test(ours) &&
      KNOWN.find(
        k =>
          k.suite === suite &&
          k.test({
            mode,
            isWild: seed % 800 >= 600,
            ours,
            theirs,
            before: expected.slice(0, at).join("\n"),
            all: expected.join("\n"),
          }),
      );
    if (known) tally(excused, known.why);
    if (known && known.goesOn) continue;
    if (known) return;
    const shape = (line: string) =>
      line
        .replace(/^(>|END|locked).*/s, ">")
        .replace(/(code=)?"(\\.|[^"\\])*"/g, (all, isCode) => (isCode ? all : ""))
        .replace(/[\d…/-]+/g, "")
        .replace(/(?<=[[{]).*/s, "")
        .slice(0, 60);
    return { at, key: `${suite}: ${ours.startsWith("DIED") ? "" : shape(theirs)} | ${shape(ours)}` };
  }
}
const [findings, tries, excused, totals] = [
  new Map<string, number>(),
  new Map<string, number>(),
  new Map<string, number>(),
  new Map<string, number[]>(),
];
const examples = new Map<string, string>();
const tally = (map: typeof tries, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
const single = async (suite: string, mode: string, seed: number, skips: number[]) =>
  (await execute(suite, mode, seed, 1, skips)).results.get(seed)!.lines;
async function examine(suite: string, mode: string, seed: number, steps: number, key: string) {
  async function attempt(skips: number[], rounds = 1) {
    const [ours, theirs] = [[], []] as string[][][];
    while (rounds--) {
      const [a, b] = await Promise.all([single(suite, mode, seed, skips), single(suite, "bun", seed, skips)]);
      if (differenceOf(suite, mode, seed, b, a)?.key !== key) return;
      (ours.push(a), theirs.push(b));
    }
    if (!ours.some(a => theirs.some(b => whole(a) === whole(b)))) return [ours[0], theirs[0]];
  }
  let skips: number[] = [];
  let found = await attempt(skips, 5);
  if (!found || findings.has(key)) return !!found;
  findings.set(key, 1);
  const deadline = Date.now() + 40e3;
  for (const width of [8, 1, 1])
    for (let top = steps; top > 0 && Date.now() < deadline; top -= width) {
      const more = Array.from({ length: width }, (_, k) => top - k).filter(k => k > 0 && !skips.includes(k));
      const smaller = more.length && (await attempt([...skips, ...more], 2));
      if (smaller) [skips, found] = [[...skips, ...more], smaller];
    }
  const [ours, theirs] = found;
  const { at } = differenceOf(suite, mode, seed, theirs, ours)!;
  const part = (mark: string, lines: string[]) =>
    lines.map(line => `\n${mark} ${line.slice(0, line.startsWith("DIED") ? 1500 : 600)}`).join("");
  const context = ours[0]?.startsWith("DIED") ? theirs.slice(0, 12) : theirs.slice(Math.max(at - 10, 0), at);
  console.log(
    `## ${suite} ${mode} CASE=${seed}/${skips}${part(" ", context)}${part("-", theirs.slice(at, at + 2))}${part("+", ours.slice(at, at + 2))}`,
  );
  return true;
}
async function compare([suite, batch]: [string, number]) {
  const [from, cases] = [batch * 200, SUITES[suite][0]];
  const expected = await execute(suite, "bun", from, cases);
  const total = totals.getOrInsert(suite, [0, 0, 0, 0, 0]);
  total[0] += expected.results.size;
  total[4] += [...expected.results.values()].filter(({ lines }) =>
    lines.some(line => /^(CASE|TIMEOUT|DIED)/.test(line)),
  ).length;
  for (const mode of modesOf(suite)) {
    // Many short runs have more cases before the engine starts, and a long one shows leaks.
    const length = batch % 4 === 0 ? 1 : batch % 3 ? 5 : cases;
    for (let at = from; at < from + cases; at += length) await check(mode, await execute(suite, mode, at, length));
  }
  async function check(mode: string, actual: typeof expected) {
    const report = (key: string, detail: string) => (
      findings.has(key) || console.log(`## ${key} in seed ${batch} (${mode}): ${detail}`),
      findings.set(key, 1)
    );
    total[1] += actual.results.size;
    if (!actual.usedEngine) total[2] += actual.results.size;
    if (expected.descriptors && actual.descriptors > expected.descriptors + 12)
      report(`${suite}: descriptors leak`, `${actual.descriptors} for ${expected.descriptors}`);
    for (const [seed, { steps, lines }] of actual.results) {
      const key =
        expected.results.has(seed) && differenceOf(suite, mode, seed, expected.results.get(seed)!.lines, lines)?.key;
      if (!key) continue;
      if (findings.has(key)) findings.set(key, findings.get(key)! + 1);
      else if (!(await examine(suite, mode, seed, steps, key))) {
        total[3]++;
        tally(tries, key);
        examples.set(key, `${mode} CASE=${seed}`);
        if (lines[0]?.startsWith("DIED")) report(key, lines[0]);
      }
    }
  }
}

try {
  await inParallel(
    suites.flatMap(suite => modesOf(suite).map(mode => [suite, mode])).values(),
    Math.ceil(availableParallelism() / 2),
    build,
  );
  const end = Date.now() + 1e3 * +(env.SECONDS_LIMIT ?? Infinity);
  function* jobs(): Generator<[string, number]> {
    for (let batch = first; batch < first + count && Date.now() < end; batch++)
      for (const suite of env.TAME && batch % 4 ? [] : suites) yield [suite, batch];
  }
  if (env.CASE) {
    const [seed, ...skips] = env.CASE.split(/[/,]/).map(Number);
    for (const mode of ["bun", ...modesOf(suites[0])])
      console.log(`## ${mode}\n${(await single(suites[0], mode, seed, skips)).join("\n")}`);
  } else await inParallel(jobs(), +(env.WIDTH ?? availableParallelism()), compare);
} finally {
  await remove(scratch);
}
for (const [suite, [cases, runs, alone, unsteady, unfinished]] of totals)
  console.log(
    `= ${suite}: ${cases} cases, ${runs} runs, ${alone} without the engine, ${unsteady} unsteady, ${unfinished} unfinished in Bun`,
  );
for (const [key, n] of [...tries].sort((a, b) => b[1] - a[1]).slice(0, 40))
  console.log(`~ ${n} unsteady: ${key} (${examples.get(key)})`);

for (const [why, n] of excused) console.log(`~ ${n} known: ${why}`);
for (const { suite, why, isRare } of KNOWN)
  if (isRare && excused.get(why)! > 5 + totals.get(suite)?.[1]! / 250)
    (console.log(`## ${suite}: too often: ${why}`), findings.set(why, 1));
console.log(`= ${findings.size} findings, in ${findings.values().reduce((a, b) => a + b, 0)} runs`);
process.exit(+!!findings.size);
