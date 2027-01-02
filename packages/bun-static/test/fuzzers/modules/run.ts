// Compares random programs for the front end with plain Bun.
//
//   bun test/fuzzers/modules/run.ts <first seed> <count> [generator,...]
//
// MODES=closed,open,... picks among the builds, and WITH and WITHOUT among the features of a generator. MINUTES ends the run early, JOBS is
// the number of builds at a time, and REDUCE the seconds for making one finding small. Findings are left in OUT, or in a temporary directory.
// COMPILER is the command to test in place of this package's. If there is a Node.js, the cases in which JavaScriptCore differs from it are left out.
// The programs only print.

import { parse } from "acorn";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Random, type Files, type Subject } from "./common";
import { GENERATORS, MIX } from "./generators";
import { reduce, treeOf } from "./reduce";

const FLAGS: Record<string, string[]> = {
  closed: ["--without", "parts"],
  open: ["--without", "closed"],
  dynamic: ["--without", "closed,layouts,snapshot"],
  linked: ["--without", "bundler"],
  parts: ["--without", "inference"],
  sealed: ["--sealed"],
  profiled: ["--sealed"],
  unbundled: ["--no-bundle", "--sealed"],
  unbundledProfiled: ["--no-bundle", "--sealed", "--with", "encapsulation"],
  minified: [],
  front: ["--front"],
  frontLinked: ["--front", "--without", "bundler"],
};
/** In these modes the program is a bundle already, for plain Bun too. */
const BUNDLES: Record<string, string[][]> = {
  unbundled: [[], ["--minify-syntax"], ["--minify-syntax", "--minify-identifiers"]],
  unbundledProfiled: [[], ["--minify-syntax", "--minify-identifiers"]],
  minified: [[], ["--minify"], ["--minify"]],
};
const USUAL = "closed closed closed open open dynamic linked parts sealed profiled unbundled minified".split(" ");

const [first, count] = process.argv.slice(2).map(Number);
const names = process.argv[4]?.split(",") ?? MIX;
const root = realpathSync(mkdtempSync(join(tmpdir(), "bun-static-fuzz-")));
const out = process.env.OUT ?? root + "-findings";
const compiler = process.env.COMPILER?.split(" ");
const { REFERENCE = Bun.which("node") } = process.env;
const end = Date.now() + 60e3 * Number(process.env.MINUTES ?? Infinity);
const totals: Record<string, number> = {};
const tally = (what: string, n = 1) => (totals[what] = (totals[what] ?? 0) + n);

const ENV = {
  ...process.env,
  BUN_ENABLE_CRASH_REPORTING: "0",
  BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  NO_COLOR: "1",
  BUN_STATIC_VERIFY: "1",
  BUN_JSC_numberOfGCMarkers: "1",
};
const BUILD_TIME = 300e3;
/** A process of server.ts. */
class Builder {
  #proc?: Bun.Subprocess<"pipe">;
  #answer = Promise.withResolvers<{ stdout: string; stderr: string; code: number; memory: number }>();
  async build(...request: string[]) {
    this.#answer = Promise.withResolvers();
    const proc = (this.#proc ??= Bun.spawn([process.execPath, join(import.meta.dir, "server.ts")], {
      env: ENV,
      stdio: ["pipe", "ignore", "ignore"],
      ipc: message => this.#answer.resolve(message),
    }));
    proc.stdin.write(JSON.stringify(request) + "\n");
    const timer = setTimeout(() => proc.kill(9), BUILD_TIME);
    const result = await Promise.race([
      this.#answer.promise,
      proc.exited.then(code => ({ stdout: "", stderr: "the compiler has crashed or hung", code, memory: Infinity })),
    ]);
    clearTimeout(timer);
    if (result.memory > 2.5e9) this[Symbol.dispose]();
    return result;
  }
  [Symbol.dispose]() {
    this.#proc?.kill(9);
    this.#proc = undefined;
  }
}
let builds = 0;

async function spawn(cwd: string, cmd: string[], timeout: number, more = {}) {
  const env = { ...ENV, ...more };
  await using proc = Bun.spawn({ cmd, cwd, env, stderr: "pipe", timeout, killSignal: "SIGKILL", maxBuffer: 5e7 });
  const [stdout, stderr, code] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
  return { stdout, stderr, code };
}
function write(directory: string, files: Files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), text);
  }
}
const RAW = `const text = require("fs").readFileSync(process.env.ENTRY, "utf8"), exported = {};
  process.env.ENTRY.endsWith(".cjs") ? Function("exports", "require", "module", text).call(exported, exported, require, { exports: exported }) : Function('"use strict";' + text)();`;

interface Finding {
  kind: "build" | "crash" | "differs";
  expected?: string;
  actual: string;
}
const gist = (stderr: string) =>
  stderr
    .split("\n")
    .filter(line => line.trim() && !/^\s*(\d+ \||\^)|^warning/.test(line))
    .slice(0, 4)
    .join("\n")
    .slice(0, 700);

class Trial {
  /** How the last program was built. */
  built = "";
  /** A new one for each build, since the compiler remembers what it has read. */
  sources = "";
  constructor(
    readonly builder: Builder,
    readonly home: string,
    readonly subject: Subject,
    readonly mode: string,
    readonly flags: string[],
    readonly bundling?: string[],
  ) {}
  /** The same program under other flags. */
  in = (mode: string) => new Trial(this.builder, this.home, this.subject, mode, FLAGS[mode], this.bundling);

  /** What each case prints. */
  async outputs(cmd: string[], count: number, seconds: number, env = {}) {
    const lines: string[] = [];
    for (let stops = 0; lines.length < count && stops < 4; stops++) {
      const { stdout, stderr, code } = await spawn(this.sources, cmd, seconds * 1000, {
        FROM: String(lines.length),
        ...env,
      });
      const ending = code > 1 || (code && this.subject.join) ? `STOPPED ${code} ${gist(stderr)}` : code ? "exit 1" : "";
      if (!this.subject.join) return [stdout + ending];
      for (const line of stdout.split("\n"))
        if (line.startsWith(`#${lines.length} `)) lines.push(line.replace(/^\S+ /, ""));
      if (lines.length < count) lines.push(ending || "STOPPED early");
      else lines[count - 1] += ending;
    }
    return lines;
  }
  async build(entry: string, program: string) {
    const profile = join(this.home, "profile");
    const run = (...more: string[]) =>
      compiler
        ? spawn(this.sources, [...compiler, entry, "-o", program, ...this.flags, ...more], BUILD_TIME)
        : this.builder.build(this.sources, entry, program, ...this.flags, ...more);
    if (!/profiled/i.test(this.mode)) return run();
    for (const file of [profile, profile + ".patterns"]) rmSync(file, { force: true });
    const recording = await run("--record", profile);
    if (recording.code) return recording;
    await spawn(this.sources, [program, "other", "arguments"], 20e3, { FROM: "0", TRAINING: "1" });
    return existsSync(profile) ? run("--profile", profile) : run();
  }
  /** Without those that keep a reference from running the whole batch. */
  async usable(cases: Files[]): Promise<Files[]> {
    if ((await this.compare(cases, 0, false)).some(result => result !== null)) return cases;
    const half = cases.length >> 1;
    return half < 5 ? [] : [...(await this.usable(cases.slice(0, half))), ...(await this.usable(cases.slice(half)))];
  }
  /** Null stands for a case that plain Bun has no single answer to. */
  async compare(cases: Files[], again = 0, isBuilt = true): Promise<(Finding | undefined | null)[]> {
    const { join: joinCases, input, runsRaw } = this.subject;
    // One that the bundler refuses would take the others with it.
    if (this.bundling && cases.length > 1 && Object.keys(joinCases!([cases[0]])).length > 1) {
      const directory = join(this.home, "sources", String(builds++));
      const good: Files[] = [];
      for (const [n, files] of cases.entries()) {
        const whole = joinCases!([files]);
        write(join(directory, `${n}`), whole);
        const { outputs } = await Bun.build({
          entrypoints: [join(directory, `${n}`, Object.keys(whole)[0])],
          target: "bun",
          minify: { syntax: this.bundling.length > 0 },
          throw: false,
        });
        try {
          const text = await outputs[0].text();
          parse(text, { ecmaVersion: "latest", sourceType: "module" });
          if (!/(require|import)\("\./.test(text)) good.push(files);
        } catch {}
      }
      if (good.length < cases.length) {
        const results = good.length ? await this.compare(good, again) : [];
        return cases.map(files => (good.includes(files) ? results[good.indexOf(files)] : null));
      }
    }
    const files = joinCases?.(cases) ?? cases[0];
    let entry = "./" + Object.keys(files)[0];
    rmSync(join(this.home, "sources"), { recursive: true, force: true });
    write((this.sources = join(this.home, "sources", String(builds++))), files);
    if (this.bundling) {
      const { code } = await spawn(
        this.sources,
        [process.execPath, "build", "--target=bun", entry, "--outfile", (entry = "./bundle.mjs"), ...this.bundling],
        60e3,
      );
      if (code) return cases.map(() => null);
    }
    const plain = [process.execPath, "--no-install", entry];
    const expected: (string | null)[] = await this.outputs(plain, cases.length, 10);
    const agree = (others: string[]) =>
      expected.forEach((text, n) => (text === others[n] && !/STOPPED|^exit 1$/.test(text)) || (expected[n] = null));
    agree(
      await this.outputs(runsRaw && !this.bundling ? [process.execPath, "-e", RAW, entry] : plain, cases.length, 10, {
        ENTRY: entry,
      }),
    );
    // Bun's bundler also changes what some programs do, above all with functions in blocks.
    if (runsRaw && !this.bundling && !this.flags.includes("bundler")) {
      const { outputs } = await Bun.build({ entrypoints: [join(this.sources, entry)], target: "bun", throw: false });
      const ENTRY = entry.replace("./", "./bundled-");
      if (outputs.length) {
        write(this.sources, {
          [ENTRY]: (await outputs[0].text()).replace(/^export default (?=require_\w+\(\);\n$)/m, ""),
        });
        agree(await this.outputs([process.execPath, "-e", RAW, entry], cases.length, 10, { ENTRY }));
      }
    }
    if (REFERENCE && (runsRaw || input || this.bundling))
      agree(await this.outputs([REFERENCE, entry], cases.length, 10));
    while (again--) agree(await this.outputs(plain, cases.length, 10));
    if (expected.every(text => text === null)) return cases.map(() => null);
    if (!isBuilt) return cases.map(() => undefined);

    const program = join(
      this.home,
      input ? `program${Bun.hash(Object.values(files)[0] + this.flags + this.mode)}` : "program",
    );
    this.built = "kept";
    if (!input || !existsSync(program)) {
      let { stdout, stderr, code } = await this.build(entry, program);
      // Only the command starts over with more stack.
      if (/Maximum call stack size|Not enough stack space/.test(stderr))
        ({ stdout, stderr, code } = await spawn(
          this.sources,
          [process.execPath, join(import.meta.dir, "../../../cli.ts"), entry, "-o", program, ...this.flags],
          BUILD_TIME,
        ));
      this.built = code
        ? "failed"
        : stdout === "front"
          ? stdout
          : /in parts/.test(stdout)
            ? /sealed/.test(`${this.flags}`)
              ? this.mode
              : "parts"
            : /are dynamic/.test(stdout)
              ? "open"
              : "closed";
      if (/--no-bundle does not take|no finished bundle/.test(stderr)) return cases.map(() => null);
      // A mistake in the closed attempt only makes the program open.
      const hidden =
        /are dynamic: (.*(is not an object|is not a function|is not iterable|is not defined|Cannot destructure|Unexpected).*)/.exec(
          stdout,
        );
      if (code || hidden)
        return cases.map(() => ({
          kind: "build",
          actual: hidden ? `in the closed attempt: ${hidden[1]}` : `${code} ${gist(stderr)}`,
        }));
    }
    const actual = await this.outputs([program], cases.length, 30);
    return cases.map((_, n) =>
      expected[n] == null || actual[n] === undefined
        ? null
        : expected[n] === actual[n]
          ? undefined
          : { kind: actual[n].includes("STOPPED") ? "crash" : "differs", expected: expected[n]!, actual: actual[n] },
    );
  }
}

const seen = new Set<string>();
/** Whether either side has an error there, and which. */
function firstDifference({ expected, actual }: Finding) {
  const [a, b] = [expected!, actual].map(text => text.split(/[\s"]+/));
  const at = Math.max(
    a.findIndex((word, n) => word !== b[n]),
    0,
  );
  return [a[at], b[at]].map(word => /^(!\w*Error|exit)/.exec(word)?.[0]).join();
}
const signatureOf = (f?: Finding | null) =>
  f &&
  f.kind +
    (f.kind === "differs"
      ? firstDifference(f)
      : f.actual
          .replace(/^[^]*STOPPED/, "")
          .split("\n")[0]
          .replace(/\d+|'.*'|".*"/g, "")
          .slice(0, 60));
async function investigate(label: string, trial: Trial, cases: Files[], found: Finding) {
  const { subject } = trial;
  // Only a real build counts.
  const isOfFront = trial.flags.includes("--front");
  if (isOfFront) trial = trial.in(trial.mode === "front" ? "closed" : "linked");
  const isSame = (f?: Finding | null) => signatureOf(f) === signatureOf(found);
  const shows = async (some: Files[]) => (await trial.compare(some, 5)).find(isSame);
  if (subject.original && (await trial.compare([subject.original]))[0] !== undefined)
    return tally("wrong before the mutation");
  if (
    !(await shows(cases)) &&
    (isOfFront || !(await shows((cases = subject.cases)))) &&
    (found.kind === "differs" || isOfFront)
  )
    return tally("not repeated");
  for (let step = cases.length >> 1; step; step >>= 1)
    for (let at = 0; at < cases.length && cases.length > step && cases.length < 8 * step;) {
      const fewer = cases.toSpliced(at, step);
      (await shows(fewer)) ? (cases = fewer) : (at += step);
    }
  const isValid =
    subject.isValid ??
    ((files: Files) => Object.entries(files).every(([name, text]) => !/js$/.test(name) || treeOf(text)));
  // The cheapest build that shows it does the reducing.
  const helpers = [trial];
  if (!subject.input && !subject.isIrreducible && !compiler)
    for (const other of [
      trial.mode === "linked" ? "frontLinked" : "front",
      ...(/closed|open|failed/.test(trial.built) ? [] : ["closed"]),
    ].map(trial.in))
      if (
        helpers.length < 2 &&
        (await other.compare(cases)).some(f => isSame(f) && (found.kind !== "differs" || f!.actual === found.actual))
      )
        helpers.unshift(other);
  const width = subject.join && found.kind !== "build" ? 60 : 1;
  for (const [helper, most] of subject.isIrreducible || cases.length > 1
    ? []
    : [...helpers.map(t => [t, width] as const), ...(width > 1 ? [[trial, 1] as const] : [])]) {
    const small = await reduce(cases[0], most, isValid, async some => (await helper.compare(some)).map(isSame));
    if (small === cases[0] || !(await shows([small]))) continue;
    cases = [small];
    break;
  }
  const last = (await trial.compare(cases, subject.join ? 0 : 30)).find(
    f => isSame(f) || (f === null && !subject.join),
  );
  if (last === null && found.kind === "differs") return tally("not repeated");
  const { kind, expected = "", actual } = last ?? found;
  const text = cases
    .flatMap(Object.entries)
    .filter(([name, text]) => !name.endsWith(".json") && text.replace(/.*\/\/ kept\n/g, "").trim())
    .map(
      ([name, text]) =>
        `${name}: ${text
          .replace(/.*\/\/ kept\n/g, "")
          .replace(/ *\n\s*/g, "\n  ")
          .trim()}`,
    )
    .join("\n");
  tally("findings");
  if (seen.size === seen.add(text.replace(/\b(\w|\d+)\b|\s/g, "")).size) return;
  let at = 0;
  while (at < actual.length && expected[at] === actual[at]) at++;
  const near = (text: string) => JSON.stringify(text.slice(Math.max(0, at - 40), at + (kind === "differs" ? 80 : 500)));
  const report = `== ${label} ${kind}, ${trial.built}: ${trial.flags.join(" ")} ${trial.bundling ? `bundled ${trial.bundling} ` : ""}${subject.note ?? ""}\n${subject.isIrreducible ? "" : text.slice(0, 1500)}\n  Bun ${near(expected)}\n  got ${near(actual)}\n`;
  write(join(out, label), { ...(subject.join?.(cases) ?? cases[0]), "report.txt": report });
  console.log(report);
}

const seeds = Array.from({ length: count }, (_, n) => first + n).values();
await Promise.all(
  Array.from({ length: Number(process.env.JOBS ?? availableParallelism()) }, async (_, job) => {
    using builder = new Builder();
    for (const seed of seeds) {
      if (Date.now() > end) break;
      const [name, random] = [names[seed % names.length], new Random(Number(Bun.hash.crc32(String(seed))))];
      const subject = GENERATORS[name](random);
      const mode = random.pick(process.env.MODES?.split(",") ?? subject.modes ?? USUAL);
      // A build that checks evaluates no declarations.
      const checks = random.chance(FLAGS[mode].includes("--sealed") ? 0.1 : 0.5);
      const flags = [...FLAGS[mode], ...(subject.flags ?? []), ...(checks ? ["--check"] : [])];
      const trial = new Trial(
        builder,
        join(root, String(job)),
        subject,
        mode,
        flags,
        BUNDLES[mode] && random.pick(BUNDLES[mode]),
      );
      if (subject.runsRaw && subject.cases.length > 10) subject.cases = await trial.usable(subject.cases);
      const results = await trial.compare(subject.cases);
      tally(`${name} cases`, results.filter(r => r !== null).length);
      tally(`${name} unclear`, results.filter(r => r === null).length);
      if (trial.built) tally(`${name} ${trial.built}`);
      const wrong = results.flatMap((r, n) => (r ? [n] : []));
      if (wrong.length) tally(`${name} wrong`, wrong.length);
      for (const n of wrong.slice(0, subject.input || subject.isIrreducible ? 4 : 1))
        await investigate(
          `${name}-${seed}-${n}`,
          trial,
          results[n]!.kind === "build" ? subject.cases : [subject.cases[n]],
          results[n]!,
        );
    }
  }),
);
rmSync(root, { recursive: true });
console.log(
  Object.entries(totals)
    .sort()
    .map(pair => pair.join(": "))
    .join(", "),
);
if (totals.findings) (console.log(`The findings are in ${out}.`), process.exit(1));
