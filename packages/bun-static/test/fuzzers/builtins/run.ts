// Compares the built-ins of the language with plain Bun's, on random cases, and reduces those that differ.
//
//   bun test/fuzzers/builtins/run.ts <first seed> <count>
//
// A seed is one program. MODES, FAMILIES and LEVELS are lists with commas that narrow the search, and SECONDS_LEFT ends it.
// ONLY=crashes leaves out other differences. NODE names a Node.js: what agrees with that is an accident of the engine, and passes.
// FLAGS has more flags for the build, and PACKAGE another copy of this package. KNOWN=1 also reports what known.ts lists.

import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import {
  edited,
  editsOf,
  FAMILIES,
  generate,
  isAccepted,
  programOf,
  randomOf,
  summaryOf,
  traitsOf,
  type Case,
  type Edits,
} from "./cases";
import { isKnown } from "./known";

/** One odd case makes all of a program open, or its arrays dynamic. So only programs that are dynamic anyway have many. */
const MODES: Record<string, { flags: string[]; cases: number; weight: number }> = {
  default: { flags: [], cases: 1, weight: 4 },
  closed: { flags: ["--without", "parts"], cases: 40, weight: 30 },
  open: { flags: ["--without", "closed"], cases: 30, weight: 4 },
  dynamic: { flags: ["--without", "closed,layouts"], cases: 150, weight: 1 },
  parts: { flags: ["--without", "inference"], cases: 1200, weight: 2 },
  sealed: { flags: ["--without", "inference", "--sealed"], cases: 600, weight: 1 },
};
const NEVER_CLOSED =
  /\b(List|View|Later|Proxy|spy|structuredClone|species|setPrototypeOf|transfer\w*|resize|maxByteLength|Iterator|isConcatSpreadable|Float16Array|Big\w+Array|SharedArrayBuffer|WeakRef|constructor:)/;
/** All cores are busy, so the compiler gains nothing from these threads. */
const THRIFTY = { BUN_JSC_numberOfGCMarkers: "1", BUN_JSC_useFTLJIT: "0" };
const { env } = process;
const [first, count] = process.argv.slice(2).map(Number);
const modes = (env.MODES?.split(",") ?? Object.keys(MODES)).flatMap(name => Array(MODES[name].weight).fill(name));
const families = env.FAMILIES?.split(",") ?? FAMILIES;
const levels = (env.LEVELS ?? "0,1,1,2,2").split(",").map(Number);
const deadline = Date.now() + 1000 * +(env.SECONDS_LEFT ?? Infinity);
const cli = join(env.PACKAGE ?? join(import.meta.dir, "../../.."), "cli.ts");
const root = mkdtempSync(join(tmpdir(), "bun-static-builtins-"));
const totals: Record<string, number> = {};
const tally = (what: string, n = 1) => void (totals[what] = (totals[what] ?? 0) + n);

async function spawn(cmd: string[], seconds: number, more = {}) {
  const settings = { ...env, BUN_ENABLE_CRASH_REPORTING: "0", BUN_STATIC_VERIFY: "1", NO_COLOR: "1", ...more };
  await using child = Bun.spawn({
    cmd,
    cwd: root,
    env: settings,
    stderr: "pipe",
    timeout: 1000 * seconds,
    killSignal: "SIGKILL",
  });
  const [out, errors, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { out, errors, code };
}
/** One line for each case. It goes on behind one that ends the process. */
async function linesOf(command: string[], seed: number, length: number, seconds: number) {
  const lines: string[] = [];
  while (lines.length < length) {
    const { out, errors, code } = await spawn([...command, `${seed}`, `${lines.length}`], seconds);
    const more = out.split("\n").slice(0, -1);
    lines.push(...more);
    // The limits are for one case, and --check uses no memory twice.
    if ((code === 137 || errors.includes("out of memory")) && more.length) continue;
    const reason = (errors.match(/SUMMARY: .*|runtime error: .*|panic.*/)?.[0] ?? errors.trim().split("\n")[0]).slice(
      0,
      150,
    );
    if (code || lines.length < length)
      lines[Math.min(lines.length, length - 1)] = code === 137 ? "END hang" : `END ${code} ${reason}`;
  }
  return lines;
}

type Job = { seed: number; mode: string; flags: string[]; file: string };
export type Finding = { kind: string; built: string; detail: string };
async function compare(job: Job, cases: Case[], isFirst = false): Promise<(Finding | undefined)[]> {
  const { seed, file } = job;
  const [exe, profile] = [`${file}.exe`, `${file}.profile`];
  writeFileSync(file, programOf(cases));
  const expected = await linesOf([process.execPath, file], seed, cases.length, 4);
  if (expected.every(line => line.startsWith("END"))) return (tally("refused by Bun"), []);
  const build = (...more: string[]) =>
    spawn([process.execPath, cli, file, "-o", exe, ...job.flags, ...more], 400, THRIFTY);
  for (const path of [exe, profile, `${profile}.patterns`]) rmSync(path, { force: true });
  // A negative seed repeats one choice, so the profile has not seen the others.
  if (job.mode === "sealed" && !(await build("--record", profile)).code)
    await linesOf([exe], -1 - seed, cases.length, 20);
  const { out, errors, code } = await (existsSync(profile)
    ? build("--profile", profile, "--keep-recorded-patterns")
    : build());
  if (code) {
    // The solver may well take each half.
    if (cases.length === 1 || errors.includes("error: the solver"))
      return [
        { kind: "build", built: job.mode, detail: (errors.match(/^\w*[eE]rror.*\n?.*/m)?.[0] ?? errors).slice(0, 250) },
      ];
    const half = cases.length >> 1;
    const found = await compare(job, cases.slice(0, half));
    if (found.some(f => f?.kind === "build")) return found;
    return [...Object.assign(Array(half), found), ...(await compare(job, cases.slice(half)))];
  }
  const chosen = out.includes("in parts") ? "parts" : out.includes("are dynamic") ? "open" : "closed";
  const built = /default|closed/.test(job.mode) ? chosen : job.mode;
  if (isFirst) (tally(`${built} programs`), tally(`${built} cases`, cases.length));
  if (isFirst && existsSync(profile)) tally("profiles");
  const actual = await linesOf([exe], seed, cases.length, 40);
  const differs = (n: number) =>
    !expected[n].startsWith("END") && actual[n] !== expected[n] && (!env.ONLY || actual[n].startsWith("END"));
  if (!cases.some((_, n) => differs(n))) return [];
  const again = await linesOf([process.execPath, file], seed, cases.length, 4);
  const other = env.NODE ? await linesOf([env.NODE, file], seed, cases.length, 4) : [];
  return cases.map((_, n) => {
    if (!differs(n) || again[n] !== expected[n]) return;
    if (actual[n].startsWith("END")) return { kind: actual[n].slice(4).replace(/0x\w+/g, ""), built, detail: "" };
    const [want, got, third] = [expected[n], actual[n], other[n] ?? ""].map(line => line.split(/[;|]/));
    const step = want.findIndex((part, k) => part !== got[k]);
    const [a, b] = [want[step] ?? "", got[step] ?? ""];
    if (b === third[step]) return void (isFirst && tally("as in Node.js"));
    const from = Math.max([...`${a}$`].findIndex((c, k) => c !== b[k]) - 30, 0);
    const quiet = (s: string) => s.replace(/ <[\w ]+>| ~('[^']*'|[^\s.]*)/g, "");
    const sorted = (s: string) => s.split(/[ .]+/).sort().join();
    const kind =
      a.includes("...") && sorted(a) === sorted(b)
        ? "ticks"
        : quiet(a) === quiet(b)
          ? "steps"
          : a.includes(" !") !== b.includes(" !")
            ? "exception"
            : "wrong";
    return { kind, built, detail: `${a.substr(from, 85)}  ≠ ${b.substr(from, 85)}` };
  });
}

/** Where builds are slow and cases are independent, one program tries many edits of many cases. */
async function reduce(job: Job, found: { c: Case; finding: Finding }[]) {
  const isLike = (a: Finding | undefined, b: Finding) => a?.kind === b.kind && a.built === b.built;
  const isBatched = (f: Finding) => f.built !== "closed" && !/^(build|hang)/.test(f.kind);
  for (const item of found.filter(item => !isBatched(item.finding))) {
    const [{ c }, kept, end] = [item, new Map() as Edits, Date.now() + 150_000];
    if (!isLike((await compare(job, [c]))[0], item.finding)) continue;
    for (const edit of editsOf(c)) {
      const smaller = edited(c, new Map([...kept, edit]));
      if (
        kept.has(edit[0]) ||
        summaryOf(smaller) === summaryOf(item.c) ||
        !smaller.statements.length ||
        Date.now() > end
      )
        continue;
      const [finding] = await compare(job, [smaller]);
      if (isLike(finding, item.finding)) (kept.set(...edit), Object.assign(item, { c: smaller, finding }));
    }
  }
  let items = found.filter(item => isBatched(item.finding));
  for (let round = 0; round < 4 && items.length; round++) {
    const singles = items.flatMap(item =>
      editsOf(item.c)
        .slice(0, round ? 40 : 14)
        .map(edit => ({ item, edit, c: edited(item.c, new Map([edit])) })),
    );
    const results = singles.length
      ? await compare(
          job,
          singles.map(s => s.c),
        )
      : [];
    const good = singles.filter((s, n) => isLike(results[n], s.item.finding));
    const sums = good.map(({ item }, n) => ({
      item,
      c: edited(
        item.c,
        new Map(
          good
            .slice(0, n + 1)
            .filter(s => s.item === item)
            .map(s => s.edit)
            .reverse(),
        ),
      ),
    }));
    const more = sums.length
      ? await compare(
          job,
          sums.map(s => s.c),
        )
      : [];
    sums.forEach(({ item, c }, n) => isLike(more[n], item.finding) && Object.assign(item, { c, finding: more[n] }));
    items = [...new Set(good.map(s => s.item))];
  }
}

const reported: { traits: Set<string>; finding: Finding }[] = [];
const isRepeat = (c: Case, { kind, built }: Finding) =>
  reported.some(
    r =>
      r.finding.kind === kind &&
      (r.finding.built === "closed") === (built === "closed") &&
      r.traits.isSubsetOf(traitsOf(c)),
  );
let next = first;
async function work(_: unknown, worker: number) {
  const directory = join(root, `work${worker}`);
  mkdirSync(directory);
  while (next < first + count && Date.now() < deadline) {
    const seed = next++;
    const random = randomOf(Math.imul(seed, 0x2c1b3c6d));
    const [mode, family, level] = [
      modes[random(modes.length)],
      families[random(families.length)],
      levels[random(levels.length)],
    ];
    const flags = [...MODES[mode].flags, ...(random(2) ? ["--check"] : []), ...(env.FLAGS?.split(" ") ?? [])];
    // Only in parts may a program change a built-in that the build has not foreseen.
    if (family === "patch" && mode !== "parts") continue;
    const extension = random(6) ? "mjs" : "cjs";
    const job = { seed, mode, flags, file: join(directory, `program.${extension}`) };
    let cases: Case[] = [];
    // Cases share the classes of their literals, so each one hides what the compiler would conclude for the others.
    const wanted = mode === "closed" && random(2) ? 5 : MODES[mode].cases;
    while (cases.length < wanted) {
      const c = generate(random, family, level, seed % 3 === 0 && MODES[mode].cases < 100);
      if (isAccepted(c) && (mode !== "closed" || !NEVER_CLOSED.test(summaryOf(c)))) cases.push(c);
    }
    if (mode === "closed") {
      writeFileSync(join(directory, "cases.json"), JSON.stringify(cases));
      const { out } = await spawn(
        [process.execPath, join(import.meta.dir, "sieve.ts"), join(directory, "cases.json")],
        40,
        THRIFTY,
      );
      cases = JSON.parse(out || "[0]").map((n: number) => cases[n]);
    }
    const all = (await compare(job, cases, true)).flatMap((finding, n) => (finding ? [{ c: cases[n], finding }] : []));
    tally("cases that differ", all.length);
    const weight = ({ c, finding }: (typeof all)[0]) => summaryOf(c).length + ((finding.detail && 1e5) || 0);
    const found = all
      .filter(f => !isRepeat(f.c, f.finding))
      .sort((a, b) => weight(a) - weight(b))
      .slice(0, MODES[mode].cases > 100 ? 12 : 3);
    await reduce(job, found);
    for (const { c, finding } of found) {
      if (isRepeat(c, finding)) continue;
      reported.push({ traits: traitsOf(c), finding });
      if (!env.KNOWN && isKnown(summaryOf(c), finding)) {
        tally("known");
        continue;
      }
      const path = join(root, `${seed}-${reported.length}.${extension}`);
      // One that could not be reduced may need the others.
      writeFileSync(
        path,
        `// Build with "${flags.join(" ")}", and run with "${seed} 0".\n${programOf(cases.includes(c) ? cases : [c])}`,
      );
      console.log(
        [path, finding.built, family, finding.kind, summaryOf(c), finding.detail.replaceAll("\n", " ")].join("\t"),
      );
      tally("findings");
    }
  }
  rmSync(directory, { recursive: true });
}
await Promise.all(Array.from({ length: +(env.JOBS ?? availableParallelism()) }, work));
console.log(
  `seeds ${first} to ${next - 1}: ${Object.entries(totals)
    .sort()
    .map(([what, n]) => `${n} ${what}`)
    .join(", ")}`,
);
if (totals.findings) process.exit(1);
rmSync(root, { recursive: true });
