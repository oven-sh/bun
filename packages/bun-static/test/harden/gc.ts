// Runs generated programs under the inspector of the heap, and compares them with plain Bun. See "Inspection" in DEVELOPING.md.
// PLANS keeps only the plans that match a pattern, and SUBJECTS only those of gc/subjects.txt.

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCompilerIn } from "../../src/bootstrap";
import * as graphs from "../fuzzers/memory/graphs";
import * as harness from "../fuzzers/memory/harness";
import * as lifetimes from "../fuzzers/memory/lifetimes";
import type { Outcome } from "./common";
import {
  build,
  cannotCheck,
  count,
  directory,
  finding,
  finish,
  inParallel,
  left,
  randomFor,
  run,
  seed,
} from "./common";
import * as stores from "./gc/stores";
import * as waits from "./gc/waits";

rmSync(harness.directory, { recursive: true });

const MODES = {
  profiled: ["--no-bundle", "--sealed", "--without", "inference"],
  large: ["--no-bundle", "--sealed", "--without", "inference"],
  sealed: ["--no-bundle", "--sealed", "--without", "inference"],
  guarded: ["--no-bundle", "--sealed", "--without", "inference,trust"],
  records: ["--no-bundle", "--sealed", "--without", "inference", "--with", "records"],
  parts: ["--without", "inference"],
  open: ["--without", "closed"],
  inferred: ["--without", "closed,parts"],
  dynamic: ["--without", "closed,layouts"],
  closed: [],
};
type Below = (limit: number) => number;
type Arguments = (string | number)[];
/** A run with a scale of 1 takes a fraction of a second. */
type Program = { source: string; training: Arguments; argumentsFor(scale: number): Arguments };

const storesWith = (hasEngine: boolean) => (below: Below, mode: string) => ({
  source: stores.generate(below, {
    isDynamic: mode !== "closed" && (hasEngine || !!below(4)),
    isInParts: !/closed|open|dynamic/.test(mode),
    hasEngine,
    favorite: mode === "records" ? "proven" : undefined,
    subjects: mode === "closed" ? 4 + below(8) : /open|dynamic/.test(mode) ? 16 : 30 + below(50),
  }),
  training: [0, 100000, 20, below(2) * below(6)],
  argumentsFor: (scale: number) => [below(1e9), 10000 * scale, (2 << below(4)) * scale],
});
const stepsOf = (file: string, steps: number) => (below: Below) => ({
  source: readFileSync(join(import.meta.dir, file), "utf8"),
  training: [below(1e6), steps],
  argumentsFor: (scale: number) => [below(1e6), steps * scale],
});
const GENERATORS: Record<string, (below: Below, mode: string) => Program> = {
  stores: storesWith(false),
  engine: storesWith(true),
  lifetimes: (below, mode) => ({
    source: lifetimes.generate(below(1e9), mode !== "closed").source,
    training: ["steps", 9000, below(2) ? 40 : 1000],
    argumentsFor: scale => ["steps", below(1e6), 100 * scale],
  }),
  waits: (below, mode) => ({
    source: waits.generate(below, /open|dynamic/.test(mode) ? 12 : 60),
    training: [0, 30, below(4) ? 80 : 1],
    argumentsFor: scale => [below(1e9), 12 * scale, below(2)],
  }),
  texts: below => ({
    source: readFileSync(join(import.meta.dir, "../moving/shelved.mjs"), "utf8"),
    training: [below(1e6), 30 << below(8)],
    argumentsFor: scale => [below(1e6), 300 * scale],
  }),
  shortage: stepsOf("gc/shortage.mjs", 10000),
  trays: stepsOf("gc/trays.mjs", 30000),
  graphs: (below, mode) => ({
    source: graphs.generate(below(1e9), mode !== "closed"),
    training: [0, 1000],
    argumentsFor: scale => [below(1e6), 500 * scale],
  }),
};
/** With this much source and so many functions, the compiler only takes pains over what has run often. */
function padding() {
  const list = (length: number, item: (n: number) => string) => `[${Array.from({ length }, (_, n) => item(n))}]`;
  const [texts, functions] = [list(170, n => `"${String(n).padEnd(1e5, "x")}"`), list(4300, n => `x => x + ${n}`)];
  return `if (${functions}.some(f => f(1) < 0)) console.log(${texts});\n`;
}
const PLANS = `shortage inferred, trays closed, shortage sealed,
  stores profiled, stores closed, waits profiled, stores profiled, stores sealed, stores open, engine profiled, lifetimes profiled, stores large,
  stores closed, stores parts, stores profiled, graphs profiled, stores dynamic, lifetimes closed, stores profiled, engine sealed, stores records,
  stores closed, stores profiled, graphs closed, engine open, lifetimes sealed, stores profiled, lifetimes open, texts profiled, texts parts,
  waits profiled, waits open, waits large, waits sealed, waits parts, waits records, waits guarded, shortage profiled`
  .split(/,\s+/)
  .filter(plan => RegExp(process.env.PLANS ?? "").test(plan));

/** As "Count" in inspector.h. */
const COUNTS = [
  "collections",
  "looks",
  "stores",
  "young edges",
  "moves",
  "moved cells",
  "compressed texts",
  "evicted texts",
  "complete collections",
  "siftings",
  "cells of spans",
  "remnants",
  "blocks",
  "trays",
  "twins",
  "parked handles",
];
function takeCounts(log: string) {
  const bytes = existsSync(log) ? readFileSync(log) : Buffer.alloc(0);
  rmSync(log, { force: true });
  if (bytes.length < 8 * COUNTS.length) return;
  COUNTS.forEach((what, n) => count(what, Number(bytes.readBigUInt64LE(8 * n))));
  if (bytes.readBigUInt64LE(8 * COUNTS.indexOf("stores"))) count("reached");
}
const causeOf = ({ status, stderr }: Outcome) =>
  /^fatal: (.*)/m.exec(stderr)?.[1] ?? (status ? "status " + status : "another result");

/** Returns what runs it once more, and says whether to go on. */
async function prepare(n: number) {
  const below = randomFor(seed * 100003 + n);
  const plan = PLANS[n % PLANS.length];
  const [generator, mode] = plan.split(" ") as [string, keyof typeof MODES];
  const { source: generated, training, argumentsFor } = GENERATORS[generator](below, mode);
  const source = mode === "large" ? padding() + generated : generated;
  const cwd = directory(generator);
  const input = MODES[mode][0] === "--no-bundle" ? "bundle.js" : "main.mjs";
  const script: string[] = [];
  const report = (cause: string, { stderr }: Outcome, ...lines: string[]) =>
    finding(`${cause} (${mode})`, `${plan} ${n}\n${lines.join("\n")}\n${stderr}`, {
      "main.mjs": source,
      "again.sh": [...script, ...lines, ""].join("\n"),
    });
  const passes = (what: string, outcome: Outcome) => {
    if (outcome.status && outcome.status !== "cut") report(what + ": " + causeOf(outcome), outcome);
    return !outcome.status;
  };
  const compile = async (...flags: string[]) => {
    const args = [input, "-o", "main", ...MODES[mode], ...flags];
    script.push(`BUN_STATIC_INSPECT=1 bun $CLI ${args.join(" ")}`);
    const built = await build(args, { cwd, env: { BUN_STATIC_INSPECT: "1" } });
    if (!built.status && flags[0] !== "--record") count(harness.kindOf(built as never) + " programs");
    return passes("build", built);
  };
  writeFileSync(join(cwd, "main.mjs"), source);
  if (input !== "main.mjs") {
    const args = ["build", "--target=bun", "main.mjs", "--outfile", input];
    script.push("bun " + args.join(" "));
    if (!passes("bundler", await run([process.execPath, ...args], { cwd }))) return;
  }
  const hasProfile = /profiled|large|records|guarded|parts/.test(mode);
  if (hasProfile) {
    if (!(await compile("--record", "profile"))) return;
    script.push("BUN_STATIC_INSPECT=0 ./main " + training.join(" "));
    const env = { BUN_STATIC_INSPECT: "0" };
    const trained = await run(["./main", ...training.map(String)], { cwd, env, timeout: 100 });
    // Recording a call of a built-in takes hundreds of times as long as making it.
    const inBun = () => run([process.execPath, input, ...training.map(String)], { cwd, timeout: 0.5 });
    if (trained.status === "timeout" && (await inBun()).status) return void count("trainings that take too long");
    if (!passes("training", trained)) return;
  }
  if (!(await compile(...(hasProfile ? ["--profile", "profile"] : [])))) return;

  return async () => {
    // A large heap takes other paths, and so does a run that nothing disturbs.
    const isLarge = !below(8);
    const args = argumentsFor(isLarge ? 12 : 1).map(String);
    const expected = await run([process.execPath, input, ...args], { cwd, timeout: 20 });
    if (expected.status) return expected.status !== "cut" && (count("runs that fail in Bun"), !!below(4));
    for (const effort of isLarge ? [0, 0.1] : [1, 1, 3, ...(below(3) ? [] : [0])]) {
      const [choice, log] = [effort ? `${1 + below(1e9)}x${effort}` : "0", join(cwd, "log" + below(1e9))];
      const ballast = effort || (isLarge && below(2)) ? 0 : 2842 - below(below(2) ? 150 : 1200);
      const env = { BUN_STATIC_INSPECT: choice, BUN_STATIC_INSPECTED: log, BALLAST: "" + ballast };
      const actual = await run(["./main", ...args], { cwd, env, timeout: isLarge && effort ? 20 : 100 });
      takeCounts(log);
      if (actual.status === "cut") return false;
      if (actual.status === "timeout" && isLarge && effort) return (count("runs that take too long to inspect"), true);
      const isFull = /^(fatal: out|RangeError: Out) of memory$/m.test(actual.stderr);
      if (ballast && isFull && expected.stdout.startsWith(actual.stdout))
        return (count("runs that fill the heap"), true);
      count("cases");
      if (!actual.status && actual.stdout === expected.stdout) continue;
      return (
        report(causeOf(actual), actual, `BUN_STATIC_INSPECT=${choice} BALLAST=${ballast} ./main ${args.join(" ")}`),
        false
      );
    }
    return true;
  };
}

const description = await run([process.execPath, "--static-tier", "--describe"], { cwd: "." });
if (!description.stdout.includes("field inspects")) (cannotCheck("this Bun has no inspector"), finish());
// Or the ballast would make a program reset its own connections.
process.env.BUN_STATIC_KEEP_CLIENTS = "1";
await Promise.all(await startCompilerIn((process.env.BUN_STATIC_COMPILER = directory("compiler"))));
await inParallel(async n => {
  const start = left();
  const again = await prepare(n);
  // Half of the time goes to builds, but none that would hardly get to run.
  const end = left() - Math.max(start - left(), 10);
  while (again && left() > (end < 45 ? 0 : end) && (await again()));
});
finish(...(process.env.PLANS || process.env.SUBJECTS ? [] : COUNTS));
