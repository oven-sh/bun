// Checks what a sealed program in parts takes for granted: the solver's facts, the fast paths of a profile, and the optimizer.
// See common.ts. ONLY names some of KINDS, and SIZES=flows:900,seals:9 what they are made of.
// CASES names a "case.js" of a finding, or several joined by empty lines, to try in place of new ones.
//
// A batch is built to record a profile, which takes no facts and no fast paths. Its other builds have to print what that or Bun does.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCompilerIn } from "../../src/bootstrap";
import { cannotCheck, cli, count, directory, finding, finish, inParallel, jobs, left, run, seed } from "./common";
import { programOf, randomOf, type Random } from "./types/program";

/** The switches of a build, without "BUN_STATIC_". */
type Variant = Record<string, number | undefined>;
const some = ({ below }: Random) => 2 + below(1e6);
/** Every other build shrinks a third of the solver's limits, in turn. More would hide each other. */
let turn = seed;
function doubting({ pick }: Random): Variant {
  const digits = Array.from({ length: 9 }, (_, n) => (turn % 6 === 2 * (n % 3) ? pick([1, 1, 2, 3]) : 0));
  return (turn++, { DOUBT: pick([1, 2]), BUDGETS: +digits.join("") });
}
const lying = (r: Random): Variant => ({
  ...r.pick<Variant>([{ CHAOS: some(r) }, { CHAOS: some(r) }, { FICKLE: 1 }]),
  PACK_ALL: r.pick([undefined, 1, some(r)]),
  RECHECK: r.pick([undefined, 1]),
});
/** The program is edited, and takes the profile that the build before has saved. */
const STALE: Variant = { RECHECK: 1 };
/** The solver takes short cuts in functions that never ran, unless it is asked for their facts. Only removed code shows a mistake. */
const COLD: Variant = {};
/** The size for a generator that has an end. */
const ALL = 0;
/** These are the same in each run, and make up its first batch of facts. */
const ONCE = [{ calls: ALL, rules: ALL }];
/** An empty program takes as long to build as a thousand cases. */
const KINDS: Record<string, { sizes: Record<string, number>; variants(r: Random): Variant[] }> = {
  // This has no profile, and so nothing to be compared with.
  facts: {
    sizes: { rules: ALL, probes: 3500, tops: 100, flows: 600, seals: 500, modules: 200 },
    variants: r => [{ ...doubting(r), DOUBT: 1 }, ...(r.chance(0.3) || SIZES ? [COLD] : [])],
  },
  probes: {
    sizes: { rules: ALL, probes: 2100, flows: 500, cycles: 60 },
    variants: r => [r.pick([{}, lying(r)]), doubting(r)],
  },
  atoms: {
    sizes: { atoms: 2100 },
    variants: r => [{ PACK_ALL: r.pick([undefined, 1]) }, r.pick([{ DOUBT: 2 }, lying(r), lying(r)])],
  },
  kernels: {
    sizes: { kernels: 1100, structs: 300, lineages: 100, mimics: 25, captures: 250, cycles: 100 },
    variants: r => [
      { PACK_ALL: r.pick([undefined, 1, 1]), INSPECT: r.pick([undefined, 1]) },
      r.pick([{ DOUBT: r.pick([1, 2]) }, STALE, lying(r), lying(r), lying(r)]),
    ],
  },
};
const ORDER = (process.env.ONLY ?? "kernels facts probes atoms facts lines kernels facts facts").split(/[ ,]/);
const SIZES = process.env.SIZES && JSON.parse(process.env.SIZES.replace(/(\w+):/g, '"$1":').replace(/.+/, "{$&}"));
const GIVEN = process.env.CASES && readFileSync(process.env.CASES, "utf8").trim().split("\n\n");

// Each thread of the compiler warms up by itself, so a build on two processors takes half the work of one on all.
const PROCESSORS = /Cpus_allowed_list:\s*(.*)/
  .exec(readFileSync("/proc/self/status", "utf8"))![1]
  .split(",")
  .map(range => range.split("-").map(Number))
  .flatMap(([from, to = from]) => Array.from({ length: to - from + 1 }, (_, n) => from + n))
  .slice(0, jobs);
const lanes = PROCESSORS.flatMap((_, n) => (n & 1 ? [] : `${PROCESSORS.slice(n, n + 2)}`));
const THRIFTY = {
  BUN_JSC_useFTLJIT: "0",
  BUN_JSC_numberOfGCMarkers: "1",
  BUN_JSC_thresholdForOptimizeAfterWarmUp: "4000",
};

async function batch(kind: string, number: number, cwd: string, lane: string) {
  const random = randomOf(number);
  const isOfPaths = kind === "kernels" || kind === "atoms";
  const once = kind === "facts" && !SIZES ? ONCE.pop() : undefined;
  const isSloppy = !isOfPaths && !once && number % 7 === 4;
  const isGuarded = (!once && number % 4 === 3) || !!process.env.GUARDS;
  // The solver has threads too.
  const pin = Bun.which("taskset") && (kind !== "facts" || number % 4) ? ["taskset", "-c", lane] : [];
  const source = isSloppy ? "main.cjs" : "main.mjs";
  async function generate(generator: string, size: number) {
    const args = [generator, `${some(random)}`, `${size || 1e9}`, isSloppy ? "1" : ""];
    const made = await run([process.execPath, join(import.meta.dir, "types/cases.ts"), ...args], {
      cwd,
      timeout: size ? 12 : 90,
    });
    if (made.status === 1 && !made.stdout) cannotCheck(`the generator of ${generator} fails: ${made.stderr}`);
    if (made.status && made.status !== "cut") count(`early ends of ${generator}`);
    return made.stdout
      .split("\n")
      .slice(0, -1)
      .map(line => JSON.parse(line) as string);
  }
  const shares = Object.entries<number>(GIVEN ? {} : (SIZES ?? once ?? KINDS[kind].sizes)).flatMap(
    ([generator, size]) =>
      Array.from({ length: Math.ceil(size / 700) || 1 }, () =>
        generate(generator, size && size / Math.ceil(size / 700)),
      ),
  );
  const cases = GIVEN ? [...GIVEN] : (await Promise.all(shares)).flat();
  const rounds = cases.map(() => random.pick(isOfPaths ? [1, 15, 60, 250, 250, 1200, 1200] : [0, 1, 1, 15, 60, 250]));
  const minify = { syntax: random.chance(0.5) };
  async function write(texts: string[]) {
    const text = await programOf(texts, rounds, isSloppy);
    const files = { "/main.mjs": text };
    const bundle =
      !isSloppy && (await Bun.build({ entrypoints: ["/main.mjs"], files, target: "bun", minify, throw: false }));
    await Bun.write(join(cwd, source), (bundle && bundle.outputs[0]) || text);
    return bundle && !bundle.success && `${bundle.logs[0]}`;
  }
  /** It may change the built-ins, and then do anything but go against a fact. */
  const isAlone = (n: number) => cases[n].includes("// Alone.");
  const skipped = new Set<number>();
  /** A line for each case, or why it has ended the process. Some changes turn fast paths off for the rest of a process. */
  async function linesOf(cmd: string[], isTest: boolean, step: number, timeout: number) {
    const lines: string[] = [];
    for (let failures = 0; lines.length < cases.length && failures < 200;) {
      let end = lines.length;
      while (end < Math.min(cases.length, lines.length + step) && !skipped.has(end) && !isAlone(end)) end++;
      if (end === lines.length && isAlone(end) && cmd[0] !== process.execPath) end++;
      if (end === lines.length) {
        lines.push("");
        continue;
      }
      const args = [lines.length, +isTest, end].map(String);
      const { status, stdout, stderr } = await run([...cmd, ...args], {
        cwd,
        timeout,
        // Only some builds have the inspector of the heap.
        env: {
          BUN_STATIC_CONFIRM: "1",
          BUN_STATIC_INSPECT: cases.slice(lines.length, end).some(text => text.includes("Bun.gc")) ? `${end}` : "0",
        },
      });
      if (status === "cut") break;
      lines.push(...stdout.split("\n").slice(0, -1));
      // A timer may run after the last line.
      if (status === 70 && lines.length === end) lines.pop();
      if (lines.length < end && (status !== "timeout" || !stdout.includes("\n")))
        ((failures += step > 20 || status === "timeout" ? 20 : 1),
          lines.push(
            `exit ${status}: ${stderr
              .replace(/^=+[^]*panic/, "")
              .slice(0, 300)
              .trim()}`,
          ));
    }
    return lines;
  }
  const hasEnded = (line?: string) => line?.startsWith("exit ") ?? true;
  function report(cause: string, details: string, n = -1) {
    const files = { [source]: readFileSync(join(cwd, source), "utf8"), "case.js": cases[n] ?? "" };
    finding(
      process.env.VERBOSE ? `${cause} ${number} ${n}` : cause,
      `${kind} ${number}, case ${n} after ${rounds[n]} rounds${isGuarded ? " with GUARDS=1" : ""}: ${details}`,
      files,
    );
  }
  async function compile(flags: string[], variant: Variant) {
    const env = Object.fromEntries(
      Object.entries({
        AUDIT: variant.FICKLE || variant.CHAOS || variant.DOUBT || flags[0] === "--record" ? undefined : "audit",
        PLANT_FAULTS: "canary",
        ...variant,
      }).map(([k, v]) => ["BUN_STATIC_" + k, v?.toString()]),
    );
    const { status, stderr } = await run(
      [
        ...pin,
        process.execPath,
        cli,
        source,
        "-o",
        "exe",
        "--without",
        isGuarded ? "inference,trust" : "inference",
        "--sealed",
        ...(isSloppy ? [] : ["--no-bundle"]),
        ...flags,
      ],
      { cwd, env: { ...env, ...THRIFTY }, timeout: 600 },
    );
    if (status && status !== "cut")
      report("a build fails", `${flags} ${JSON.stringify(variant)} ${status}\n${stderr.slice(-1200)}`);
    // Where the emitter finds its own use of ownership wrong, it does without.
    const faults = existsSync(join(cwd, "audit"))
      ? readFileSync(join(cwd, "audit"), "utf8").split("unsafe code for ")
      : [];
    const canary = faults.findIndex(fault => fault.startsWith("function canary("));
    if (!status && env.BUN_STATIC_AUDIT)
      canary < 0 ? cannotCheck("the audit misses its canary") : (faults.splice(canary, 1), count("audited builds"));
    if (!status && variant.RECHECK) {
      const { status, stderr } = await run(["./exe", "-1"], { cwd, timeout: 60 });
      if (stderr.includes("refuted")) count("rechecked builds");
      else if (status !== "cut") cannotCheck("the recheck misses its canary");
    }
    for (const [lack, all] of Map.groupBy(faults, fault => /has no proof of .*/.exec(fault)?.[0])) {
      // Now and then, it cannot tell that a path is impossible.
      if (lack) count("unproven functions", all.length);
      if (lack && all.length > (process.env.VERBOSE ? 0 : 4) && (isOfPaths || !lack.endsWith("a value")))
        report(`the audit ${lack}`, `${JSON.stringify(variant)} in ${all.length} functions such as ${all[0]}`);
    }
    rmSync(join(cwd, "audit"), { force: true });
    return (count("builds", +!status), !status);
  }

  const drop = (why?: string) =>
    left() > 0 &&
    (process.env.VERBOSE && report("dropped", why!),
    count("dropped batches"),
    console.log(`dropped ${kind} ${number}: ${why}`));

  const refusal = await write(cases);
  if (refusal) return drop(refusal);
  let expected = await linesOf([process.execPath, source], true, 500, 6);
  if (expected.length < cases.length) return drop(expected.at(-1));
  expected.forEach((line, n) => hasEnded(line) && (cases[n] = "function run§() {}") && skipped.add(n));
  await write(cases);
  let plain = expected;
  if (kind !== "facts") {
    if (!(await compile(["--record", "profile"], {}))) return;
    await linesOf(["./exe"], false, 500, 10);
    if (!existsSync(join(cwd, "profile"))) return drop("it leaves no profile");
    const profile = readFileSync(join(cwd, "profile"));
    plain = await linesOf(["./exe"], true, 100, 10);
    writeFileSync(join(cwd, "profile"), profile);
    if (plain.length < cases.length) return drop(plain.at(-1));
  }
  plain.forEach((line, n) => {
    if (skipped.has(n) || line === expected[n]) return;
    // Probes reach corners where the runtime is known to differ.
    if (
      (kind !== "probes" && !line.startsWith("exit timeout")) ||
      /^exit SIG/.test(line) ||
      process.env.VERBOSE === "2"
    )
      report("it differs from Bun", differenceOf(expected[n], line), n);
    if ((count("unlike Bun"), hasEnded(line))) skipped.add(n);
  });

  const variants = once ? [{ DOUBT: 1 }, { ...COLD, RECHECK: 1 }] : KINDS[kind].variants(random);
  for (const variant of variants) {
    const flags =
      kind === "facts" ? [] : ["--profile", variant === STALE ? "saved" : "profile", "--keep-recorded-patterns"];
    if (variant === STALE) {
      // They keep their names, and many of their lines.
      for (let n = 1; n < cases.length; n += 2 + random.below(2))
        if (!skipped.has(n) && !skipped.has(n - 1)) [cases[n - 1], cases[n]] = [cases[n], cases[n - 1]];
      await write(cases);
      plain = expected = await linesOf([process.execPath, source], true, 500, 6);
      cases.forEach((_, n) => hasEnded(expected[n]) && skipped.add(n));
      count("stale profiles");
    } else if (variants.includes(STALE)) flags.push("--save-profile", "saved");
    if (!(await compile(flags, variant))) return;
    // In a longer run, the caches are full and the runtime has given up on some things.
    const [short, long] = await Promise.all([
      linesOf(["./exe"], true, isOfPaths ? 3 : 20, 10),
      isOfPaths ? linesOf(["./exe"], true, 200, 10) : ([] as string[]),
    ]);
    short.forEach((marked, n) => {
      if (skipped.has(n)) return;
      if (marked === expected[n]) marked = long[n] ?? marked;
      // Each mark is a place where an object that has not escaped has turned up again.
      const line = marked.replaceAll("\x01", "");
      (count("cases"), count(kind), count("tracked flows", marked.length - line.length));
      count("reached", +(variant.DOUBT ? line !== marked : rounds[n] > 1));
      if (line === expected[n] || line === plain[n] || (kind === "facts" && !hasEnded(line))) return;
      if (kind === "facts" && /^exit (0|1|timeout):/.test(line)) return;
      const cause = /refuted\t[^\t]*|^exit \w+/.exec(line.replace(/^.*(?=refuted)/, ""))?.[0] ?? "a wrong result";
      report(`${cause} in ${kind}`, `${JSON.stringify(variant)} ${flags}\n${differenceOf(plain[n], line)}`, n);
    });
  }
  if (once) required.add("audited builds").add("rechecked builds");
}
function differenceOf(expected: string, actual: string) {
  const at = actual.startsWith("exit ")
    ? 0
    : Math.max(0, [...(expected + "\n")].findIndex((c, n) => c !== actual[n]) - 40);
  return `expected ${expected.slice(at, at + 100)}\n     got ${actual.slice(at, at + (at ? 100 : 300))}`;
}

async function lines(number: number, cwd: string) {
  const { status, stdout, stderr } = await run(
    [process.execPath, join(import.meta.dir, "types/lines.ts"), `${number}`, "10"],
    { cwd, timeout: 120 },
  );
  if (!status) count("optimized functions", +stdout);
  else if (status !== "cut")
    finding("the optimizer changes a function", `lines ${number}: ${stderr}`, { "lines.txt": stdout });
}

/** An older fuzzer, with the newer checkers. */
async function annotations(number: number, cwd: string, lane: string) {
  const pin = Bun.which("taskset") ? ["taskset", "-c", lane] : [];
  const cmd = [...pin, process.execPath, join(import.meta.dir, "../fuzzers/annotations.ts"), `${number}`, "1"];
  const env = { ...THRIFTY, TMPDIR: cwd, CASES: "300", BUN_STATIC_RECHECK: "1" };
  const { status, stdout, stderr } = await run(cmd, { cwd, env, timeout: 600 });
  if (/^0 findings/m.test(stdout)) count("annotated cases", 300);
  else if (stdout || status !== "cut")
    finding("an annotation is trusted", `annotations ${number}: ${stdout}${stderr}`, {});
}

/** A kind that has had time for a batch has to have checked something. */
const required = new Set<string>();
async function work(n: number) {
  const [number, cwd, lane] = [seed * 1e5 + n, directory(), lanes.pop()!];
  const kind = process.env.ONLY || left() > 65 ? ORDER[n % ORDER.length] : left() > 40 ? "facts" : "lines";
  if (kind in KINDS && left() > 150) required.add(kind);
  if (kind === "facts" && !GIVEN) required.add("tracked flows");
  await ({ lines, annotations }[kind] ?? batch.bind(null, kind))(number, cwd, lane);
  lanes.push(lane);
  if (!process.env.KEEP) rmSync(cwd, { recursive: true, force: true });
}
await Promise.all(await startCompilerIn((process.env.BUN_STATIC_COMPILER = directory("compiler"))));
await inParallel(work, 12, lanes.length);
finish(...required);
