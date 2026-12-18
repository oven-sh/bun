// Checks that a build without trust survives wrong facts: each case has to stay right, or to end at a guard.
// See common.ts and src/parts/lies.ts. The cases are those of types.ts and own.ts, and a build without the solver judges them.
//
// TRUST=1 also counts what the same lies do to a build that trusts them. ONLY names generators, and PROGRAM picks one program.

import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCompilerIn } from "../../src/bootstrap";
import { build, count, directory, finding, finish, inParallel, jobs, left, randomFor, run, seed } from "./common";
import type { Outcome } from "./common";
import { KEY, SPIES, swap } from "./lies/swaps";
import * as own from "./own/cases";
import * as types from "./types/program";

const CASES = 600;
const GENERATORS = (process.env.ONLY ?? "swaps own kernels swaps atoms swaps flows").split(/[ ,]/);
const IS_AT_GUARD = /its build (ruled out|removed)/;

async function casesOf(generator: string, seed: number, cwd: string) {
  const script = join(import.meta.dir, "types/cases.ts");
  const { stdout } = await run([process.execPath, script, generator, seed + "", CASES + ""], { cwd, timeout: 20 });
  const lines = stdout.split("\n").slice(0, -1);
  return lines.map(line => JSON.parse(line) as string).filter(text => !text.includes("// Alone."));
}
async function programOf(generator: string, below: (limit: number) => number, cwd: string) {
  if (generator === "own") {
    const cases = Array.from({ length: CASES }, (_, id) => own.caseOf(id, below, false));
    const argsOf = (from: number, to: number, isTest: boolean) => [from, to, isTest ? "test" : "train"];
    return { cases: cases.map(one => one.code), source: own.programOf(cases, { hasEngine: false }), argsOf };
  }
  const random = types.randomOf(below(1e6));
  const cases =
    generator === "swaps"
      ? Array.from({ length: CASES }, () => swap(random))
      : await casesOf(generator, below(1e6), cwd);
  const rounds = cases.map(() => [1, 15, 250, 1200][below(4)]);
  const argsOf = (from: number, to: number, isTest: boolean) => [from, +isTest, to];
  return { cases, source: SPIES + (await types.programOf(cases, rounds, false)), argsOf };
}
function verdictOf(wanted: Outcome, { status, stdout, stderr }: Outcome) {
  if (IS_AT_GUARD.test(stderr)) return "stopped";
  if (/dropped|owned object/.test(stderr)) return "used after a drop";
  return status && status !== 1
    ? status === "timeout"
      ? "hung"
      : "crashed"
    : stdout === wanted.stdout
      ? "right"
      : "wrong";
}

async function check(n: number, cwd: string) {
  const [below, generator] = [randomFor(seed * 4096 + n), GENERATORS[n % GENERATORS.length]];
  const { cases, source, argsOf } = await programOf(generator, below, cwd);
  const bundle = await Bun.build({
    entrypoints: ["/main.mjs"],
    files: { "/main.mjs": source },
    target: "bun",
    throw: false,
  });
  if (!bundle.success) return (console.log(bundle.logs[0] + ""), count("dropped programs"));
  const text = await bundle.outputs[0].text();
  writeFileSync(join(cwd, "main.mjs"), text);
  async function compile(name: string, flags: string, env = {}) {
    const args = ["main.mjs", "-o", name, "--sealed", "--no-bundle", ...flags.split(" ").filter(Boolean)];
    const { status, stderr } = await build(args, { cwd, env });
    if (status && status !== "cut" && name !== "trusting")
      finding("a build fails", ["program " + n, flags, JSON.stringify(env), stderr.slice(-1000)].join("\n"), {
        "main.mjs": text,
      });
    return !status;
  }
  const start = (name: string, from: number, to: number, isTest = true) =>
    run(["./" + name, ...argsOf(from, to, isTest).map(String)], { cwd, timeout: isTest ? 5 : 60 });

  if (!(await compile("plain", "--record p"))) return;
  await start("plain", 0, cases.length, false);
  if (!existsSync(join(cwd, "p"))) return count("dropped programs");
  const isChecked = /own|swaps/.test(generator) && !!below(3);
  const flags = (below(4) ? "--profile p" : "") + (isChecked ? " --check" : "");
  // Without lies, no guard may fail.
  const [isHonest, lies, names] = [n % 5 === 4, [1 + below(1e6), [3, 8, 20, 50][below(4)]], ["guarded"]];
  const env: Record<string, string> = { BUN_STATIC_PLAN_ALL: "1", ...(isChecked && { BUN_STATIC_DANGLING: "1" }) };
  // The functions of a case end with a digit. Some run when the program starts, and a lie there would stop all cases.
  for (const pattern of ["[0-9]$", "^(run|c|_[fg]c)[0-9_]+$", "^(run|c)[0-9]+$", undefined]) {
    if (!pattern) return count("dropped programs");
    if (!isHonest && generator === "swaps") env.BUN_STATIC_PLANT_BLINDNESS = KEY;
    else if (!isHonest) env.BUN_STATIC_LIES = [...lies, pattern].join(":");
    if (!(await compile("guarded", flags + " --without trust", env))) return;
    if (isHonest || !IS_AT_GUARD.test((await start("guarded", 0, 0)).stderr)) break;
  }
  if (process.env.TRUST && !isHonest && (await compile("trusting", flags, env))) names.push("trusting");
  if (!(await compile("plain", "--without solver,ownership"))) return;

  for (let id = 0; id < cases.length && left() > 0; id++) {
    const [wanted, ...all] = await Promise.all(["plain", ...names].map(name => start(name, id, id + 1)));
    if (wanted.status || all.some(one => one.status === "cut")) continue;
    const [verdict, trusted] = all.map(one => verdictOf(wanted, one));
    (count("cases"), count(isHonest ? "without lies" : verdict), count("reached", +(verdict === "stopped")));
    if (trusted) count(trusted + " with trust");
    if (verdict === "right" || (verdict === "stopped" && !isHonest)) continue;
    const details = [
      "program " + n + ": " + argsOf(id, id + 1, true).join(" "),
      flags + " " + JSON.stringify(env),
      all[0].stderr.slice(0, 300),
      cases[id],
    ];
    finding(verdict + " in " + generator + (process.env.VERBOSE ? [, n, id].join(" ") : ""), details.join("\n"), {
      "main.mjs": text,
    });
  }
}
async function work(n: number) {
  const cwd = directory(n + "");
  await check(n, cwd);
  if (!process.env.KEEP) rmSync(cwd, { recursive: true, force: true });
}

await Promise.all(await startCompilerIn((process.env.BUN_STATIC_COMPILER = directory("compiler"))));
await (process.env.PROGRAM ? work(+process.env.PROGRAM) : inParallel(work, 30, Math.ceil(jobs / 2)));
finish();
