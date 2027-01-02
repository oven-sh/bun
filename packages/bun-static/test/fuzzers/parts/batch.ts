// Builds many cases as one program, and compares each with plain Bun.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomFrom, type Case } from "./programs";
import { edited, guarded, GUARDS, reductions } from "./syntax";

export interface Mode {
  flags: string[];
  /** A stale one is from other code. */
  profile?: "fresh" | "saved" | "stale" | "recording";
  cases?: number;
  /** The file that makes its cases, if not programs.ts. */
  from?: "numbers" | "hunches" | "aliases" | "stretches" | "places" | "guesses" | "flows";
  isSloppy?: boolean;
  /** Its cases have about one operation, and get many inputs. */
  isTiny?: boolean;
  isMinified?: boolean;
  /** So long that the build first compiles the compiler. */
  isPadded?: boolean;
}
/** The inputs, and a change to the built-ins. */
export interface Plan {
  seed: number;
  change: number;
}
export interface Finding {
  index: number;
  plan: Plan;
  kind: "build" | "crash" | "differs" | "engine";
  detail: string;
}

const HARNESS = readFileSync(join(import.meta.dir, "harness.js"), "utf8");
export const CLI = process.env.CLI?.split(" ") ?? [process.execPath, join(import.meta.dir, "../../../cli.ts")];
export const counts = { builds: 0, cases: 0, rounds: 0, episodes: 0, disputed: 0 };

export async function run(cmd: string[], env = {}, seconds = 60) {
  await using child = Bun.spawn(cmd, {
    env: { BUN_STATIC_PLAN_ALL: "1", ...process.env, BUN_ENABLE_CRASH_REPORTING: "0", ...env },
    stderr: "pipe",
    timeout: seconds * 1000 * Number(process.env.SLOWER ?? 1),
    killSignal: "SIGKILL",
  });
  const [out, errors, code] = await Promise.all([child.stdout.text(), child.stderr.text(), child.exited]);
  return { out, errors, code };
}
export async function build(file: string, exe: string, flags: string[], keepsText = false) {
  counts.builds++;
  const parts = flags.includes("closed") ? [] : ["--without", "inference"];
  const all = [...CLI, file, "-o", exe, ...parts, ...flags, ...(process.env.FLAGS?.split(" ") ?? [])];
  const env = { BUN_STATIC_VERIFY: "1", ...(!keepsText && { BUN_STATIC_FUNCTION_TEXT: "source" }) };
  const { code, errors } = await run(all, env, 600);
  return code ? `${code} ${errors.slice(0, 700)}` : "";
}
export function scratch() {
  const path = mkdtempSync(join(tmpdir(), "bun-static-fuzz-"));
  const remove = () => void (process.env.KEEP ? console.log("kept", path) : rmSync(path, { recursive: true }));
  return { file: (name: string) => join(path, name), [Symbol.dispose]: remove };
}
export function firstDifference(expected: string, actual: string) {
  let at = 0;
  while (at < expected.length && expected[at] === actual[at]) at++;
  const around = (text: string) => text.slice(Math.max(0, at - 30), at) + "‸" + text.slice(at, at + 50);
  return `bun:    ${around(expected)}\nstatic: ${around(actual)}`;
}

const testOf = (c: Case, f: string) =>
  `test(${c.seed}, ${c.rounds}, ${JSON.stringify(c.kinds)}, ${c.isAsync}, ${f}, ${c.isAsync || /\dn\b/.test(c.text)});\n`;
const startOf = (mode: Mode) =>
  mode.isSloppy ? `const { readFileSync } = require("fs");\n` : `// @bun\nimport { readFileSync } from "fs";\n`;
const endOf = (more = "") => `main(JSON.parse(readFileSync(process.argv[2], "utf8")), x => console.log(x)${more});\n`;
export const programOf = (cases: Case[], mode: Mode) =>
  startOf(mode) +
  HARNESS +
  // The build evaluates nothing behind a statement that is no declaration.
  cases.map((c, n) => c.text.replaceAll("_$", "_" + n) + "\n").join("") +
  cases.map((c, n) => testOf(c, "run_" + n)).join("") +
  endOf();
const EMPTY = "function run_$() {}";

/** A line for each case. The program starts again behind one that has ended it. */
async function lines(cmd: string[], file: string, plan: object, count: number, env = {}, seconds = 60) {
  const all: string[] = [];
  for (const start = performance.now(); all.length < count;) {
    writeFileSync(file, JSON.stringify({ ...plan, from: all.length }));
    const { out, errors, code } = await run([...cmd, file], env, seconds);
    all.push(...out.split("\n").slice(0, -1));
    if (all.length === count && code) all.pop();
    if (all.length < count) all.push(`!${code} ${errors.slice(0, 600)}`);
    if (performance.now() - start > 150e3 * Number(process.env.SLOWER ?? 1)) break;
  }
  return all;
}

export async function compare(given: Case[], mode: Mode, plans: Plan[]): Promise<Finding[]> {
  using directory = scratch();
  const extension = mode.isSloppy ? ".cjs" : ".mjs";
  const [source, screen, exe, plan, profile] = ["main" + extension, "screen" + extension, "exe", "plan", "profile"].map(
    directory.file,
  );
  const interpreted = { BUN_JSC_useJIT: "0", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
  const training: Plan = { seed: 0, change: -1 };

  /** Writes the program, and returns how many rounds of each case are sound in each plan. */
  async function prepare(cases: Case[], plans: Plan[]) {
    const texts = cases.map(c => {
      try {
        // Those end by themselves, and have sparse arrays.
        const body = mode.from === "guesses" ? c.text : guarded(c.text);
        const text = `(() => { ${mode.isSloppy ? "" : '"use strict";'} ${body}\nreturn run_$.bind(); })()`;
        return (new Function(text), text);
      } catch {
        return "null.x";
      }
    });
    const attempts = cases.map(
      (c, n) =>
        `try { ${testOf(c, texts[n])} } catch { test(0, 1, [], false), ($fuel = -1); }\n` +
        "if ($isSpoiled()) cases.at(-1).run = () => ($fuel = -1);\n",
    );
    writeFileSync(screen, startOf(mode) + HARNESS + GUARDS + attempts.join("") + endOf(", $isSpoiled"));
    const limits: number[][] = [];
    for (const p of plans)
      limits.push(
        await lines([process.execPath, screen], plan, p, cases.length, {}, 10 / Number(process.env.SLOWER ?? 1)).then(
          all => cases.map((_, n) => +all[n] || 0),
        ),
      );
    let text = programOf(
      cases.map((c, n) => (limits.some(l => l[n]) ? c : { ...c, text: EMPTY })),
      mode,
    );
    writeFileSync(source, text);
    if (mode.isMinified) {
      const options: Bun.BuildConfig = { entrypoints: [source], target: "bun", minify: { syntax: true }, throw: false };
      const short = await (await Bun.build(options)).outputs[0]?.text();
      // The minifier may put a constant in the place of a target.
      try {
        if (transpiler.scan(short)) writeFileSync(source, (text = short));
      } catch {}
    }
    if (mode.isPadded) writeFileSync(source, `${text}\n/*${" ".repeat(4.3e6)}*/\n`);
    return limits;
  }

  // The bundler refuses a few things that only throw when they run.
  const transpiler = new Bun.Transpiler({ loader: "js", inline: true, minify: { syntax: true } } as any);
  const cases = given.map(c => {
    try {
      if (mode.isSloppy || mode.isMinified) transpiler.transformSync(c.text);
      return c;
    } catch {
      return { ...c, text: EMPTY };
    }
  });
  const flags = [...mode.flags, ...(mode.isSloppy || mode.flags.includes("closed") ? [] : ["--no-bundle"])];
  const findings: Finding[] = [];
  const failed = (detail: string): Finding[] => [{ index: -1, plan: plans[0], kind: "build", detail }];
  let [limits, error] = [undefined as number[][] | undefined, ""];
  if (mode.profile === "recording") flags.push("--record", profile);
  else if (mode.profile) {
    const [rounds, ...rest] = await prepare(mode.profile === "stale" ? cases.map(mutated) : cases, [
      training,
      ...plans,
    ]);
    if (mode.profile !== "stale") limits = rest;
    if ((error = await build(source, exe, [...flags, "--record", profile]))) return failed(error);
    // Runs that differ put the code into several groups.
    for (const limits of [rounds, rounds.map((n, k) => Math.min(n, cases[k].seed % 3))])
      (await lines([exe], plan, { ...training, limits }, cases.length, {}, 120)).forEach(
        (detail, index) => detail[0] === "!" && findings.push({ index, plan: plans[0], kind: "crash", detail }),
      );
    const saved = mode.profile === "fresh" ? profile : profile + ".saved";
    if (
      saved !== profile &&
      (error = await build(source, exe, [...flags, "--profile", profile, "--save-profile", saved]))
    )
      return failed(error);
    flags.push("--profile", saved);
  }
  limits ??= await prepare(cases, plans);
  if ((error = await build(source, exe, flags))) return failed(error);
  counts.cases += limits[0].filter(n => n).length;

  for (const [k, p] of plans.entries()) {
    const linesOf = (cmd: string[], env = {}) => lines(cmd, plan, { ...p, limits: limits[k] }, cases.length, env);
    const [expected, actual] = [await linesOf([process.execPath, source], interpreted), await linesOf([exe])];
    let second: string[] | undefined;
    for (const [index, line] of actual.entries()) {
      counts.rounds += limits[k][index] ?? 0;
      if (line === expected[index] || expected[index]?.[0] !== '"' || findings.some(f => f.index === index)) continue;
      // Such a program does not use memory again.
      if (line.includes("fatal: out of memory") && (flags.includes("--check") || process.env.BUN_STATIC_STRESS))
        continue;
      // This plan has views of the engine, which inherit from the engine's built-ins.
      if (
        p.seed === 2 &&
        line[0] === '"' &&
        mode.isTiny &&
        /setPrototypeOf|valueOf|toString"|\.toString\)/.test(cases[index].text)
      )
        continue;
      // The stacks have different sizes.
      if (expected[index].includes("overflow")) continue;
      if (line[0] !== '"') {
        findings.push({ index, plan: p, kind: "crash", detail: line });
        continue;
      }
      // Where the engines disagree, either may be right.
      second ??= await linesOf([Bun.which("node") ?? process.execPath, source]);
      const [a, b, c] = [expected[index], line, second[index] ?? ""].map(text => text.split("\\t"));
      const round = a.findIndex((text, n) => text !== b[n] || text !== c[n]);
      // The engine's functions do not inherit the harness's toString.
      if ((a[round] !== c[round] || line.includes("[native code]")) && !process.env.DISPUTED) counts.disputed++;
      else
        findings.push({
          index,
          plan: p,
          kind: "differs",
          detail: firstDifference(expected[index], line).replaceAll('\\"', '"'),
        });
    }
  }
  return findings;
}

/** The same names and most of the same lines, with other effects. */
function mutated(c: Case): Case {
  const random = randomFrom(c.seed);
  const edits = reductions(c.text).filter(([start, end, other]) => other && end - start < 60);
  const text = edits.length ? edited(c.text, [edits[Math.floor(random() * edits.length)]]) : c.text;
  return {
    ...c,
    text: text.replace(/\ba:|\bget g\b|\bm\(/g, found => (random() < 0.3 ? found.replace(/\w(?=\W?$)/, "e") : found)),
  };
}
