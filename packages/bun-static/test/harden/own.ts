// Ownership: bun test/harden/own.ts <seed> <seconds>
// Builds programs of many small cases, runs them with inputs that their profiles have not seen, and compares that with Bun.
// Most builds also end once anything has an object that was dropped. See "Dangling references" in DEVELOPING.md.

import { renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startCompilerIn } from "../../src/bootstrap";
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
import { ADDABLE, caseOf, programOf, twisted } from "./own/cases";
import { uniqueCase, uniqueProgram } from "./own/unique";

const DANGLING = { BUN_STATIC_DANGLING: "1" };
const ALL = { BUN_STATIC_PLAN_ALL: "1" };
/** The checker never uses a cell again and adds calls, so some builds go without it. */
const BUILDS: [flags: string, env: Record<string, string>][] = [
  ["--check --profile p", { ...DANGLING, ...ALL }],
  ["--check --profile p --without records", DANGLING],
  ["--check", { ...DANGLING, ...ALL }],
  ["--profile p --without records", { BUN_STATIC_INSPECT: "1" }],
  ["--check --profile p --without records", { ...DANGLING, ...ALL }],
  ["--check --profile p --with records", { ...DANGLING, ...ALL }],
  ["--check --profile p --without records", ALL],
];
/** Bun replaces lone surrogates in a path, while static code keeps them, as Node does. */
const FAITHFUL_PATH = String.raw`
  const shift = (x, from, by) => typeof x === "string" || x instanceof String ? x.split("").map(c => c.charCodeAt(0) - from >> 11 ? c : String.fromCharCode(c.charCodeAt(0) + by)).join("") : x;
  const mapValues = (o, f) => Object.fromEntries(Object.entries(o).map(([k, x]) => [k, f(x)]));
  const back = x => typeof x === "object" ? mapValues(x, back) : shift(x, 0xe000, -0x800);
  const path = mapValues(process.getBuiltinModule("path"), f => (...args) => back(f(...args.map(x => shift(x, 0xd800, 0x800)))));`;
/** The build that records judges these, in which every static build differs from Bun. */
const DIFFERS = [
  // An array that is its own separator.
  /\b(\w+)(?:\.join|\[\w+\])\(\[?\1|join\.call\((Y\w+), \[?\2|\b[pq]\.join\(|(\.join|\[name\])\([pq]\b/,
  /instanceof \(?Y|basename\([^;]*,/,
  // A string of more than static code has room for.
  /\.replace[^]*\.replace/,
  // A pattern inherits its "lastIndex".
  /(= \/|new RegExp)[^]*(__proto__|setPrototypeOf)/,
];
const MAX_FAILURES = 6;
/** A case that Bun has not run in the same way may be. */
const isEndless = ({ status, stderr }: Outcome) =>
  status === "timeout" || status === "SIGKILL" || /out of memory/.test(stderr);
const linesOf = ({ stdout }: Outcome) => stdout.split("\n").slice(0, -1);
const complaintOf = ({ stderr }: Outcome) =>
  stderr.replace(/^(owner|drops|collections): .*\n/gm, "").replace(/^=+\n[^]*?(panic.*)[^]*/m, "$1");

async function check(n: number, cwd: string) {
  const below = randomFor(seed * 4096 + n);
  let [flags, env] = BUILDS[Number(process.env.BUILD_KIND ?? seed + n) % BUILDS.length];
  if (n % 3 === 2 || process.env.GUARDS) flags += flags.includes("--without") ? ",trust" : " --without trust";
  const hasEngine = !below(3);
  const style = {
    hasEngine,
    // The objects of the engine do not inherit those.
    added: hasEngine || !below(3) ? [] : ADDABLE.filter(() => below(2)),
    isSloppy: (!below(6) && !!env.BUN_STATIC_DANGLING) || !!process.env.SLOPPY,
  };
  const length = Number(process.env.CASES ?? 1000 + below(2000));
  const cases = Array.from({ length }, (_, id) => caseOf(id, below, style.isSloppy));
  const plain = Math.ceil(0.85 * length);
  // Bun gives the functions of a script other names and texts.
  const compared = style.isSloppy ? 0 : plain;
  for (let id = plain; id < length; id++) cases[id] = twisted(cases[id], below);
  const [main, reference] = ["main", "reference"].map(name => name + (style.isSloppy ? ".cjs" : ".mjs"));
  let source = programOf(cases, style);
  if (!style.isSloppy) {
    writeFileSync(join(cwd, main), source);
    const bundle = await Bun.build({ entrypoints: [join(cwd, main)], target: "bun", minify: { syntax: !!below(2) } });
    source = await bundle.outputs[0].text();
  }
  writeFileSync(join(cwd, main), source);
  writeFileSync(
    join(cwd, reference),
    source
      .replace(/import \* as path .*/, FAITHFUL_PATH)
      .replace(/\w+ (\{ basename.*\}).*/, (_, names) => `const ${names.replaceAll(" as ", ": ")} = path;`),
  );

  const setting = `program ${n}: ${Object.keys(env).join(" ")} ${flags}`;
  function report(cause: string, details: string, id = -1) {
    const one = cases[id];
    const files = { [main]: source, ...(one && { [main.replace("main", "case")]: programOf([one], style) }) };
    finding(
      one ? `${cause} in ${n}.${one.name}` : cause,
      [setting, details.slice(0, 700), one?.code].join("\n"),
      files,
    );
  }
  async function compile(flags: string, env = {}) {
    const built = await build(
      [main, "-o", "main", "--sealed", ...(style.isSloppy ? [] : ["--no-bundle"]), ...flags.split(" ")],
      { cwd, env },
    );
    if (built.status === "SIGKILL") cannotCheck("a build was killed");
    else if (built.status && built.status !== "cut")
      report(
        "the build fails: " + /^\w*error.*/im.exec(built.stderr),
        built.stderr.slice(-700),
        Number(/unsafe code[^]*?c(\d+)/.exec(built.stderr)?.[1]),
      );
    return !built.status;
  }
  const start = (command: string[], from: number, to: number, mode: string, stress = 0) =>
    run([...command, from + "", to + "", mode], {
      cwd,
      env: { BUN_STATIC_STRESS: stress + "", BUN_STATIC_INSPECT: stress + "", BUN_STATIC_STATS: "1" },
      timeout: 70,
    });
  const [BUN, PLAIN, STATIC] = [[process.execPath, reference], ["./plain"], ["./main"]];
  const judgeOf = (id: number) => (id < compared && !DIFFERS.some(one => one.test(cases[id].code)) ? BUN : PLAIN);

  const expected = linesOf(await start(BUN, 0, compared, "test"));
  const end = expected.length < compared ? (count("programs that Bun did not finish"), expected.length) : length;
  if (flags.includes("--profile")) {
    if (!(await compile("--record p --without delays,futures,idioms,scalars"))) return;
    renameSync(join(cwd, "main"), join(cwd, "plain"));
    const trained = await start(PLAIN, 0, end, "train");
    if (trained.status === "cut" || isEndless(trained)) return count("untrained");
    if (trained.status) return report("training ends with " + trained.status, trained.stderr, linesOf(trained).length);
  }
  if (!(await compile(flags, env))) return;

  if (process.env.KEEP) writeFileSync(join(cwd, "built"), setting);
  let failures = 0;
  async function compare(from: number, to: number, mode: string, stress = 0) {
    while (from < to && failures < MAX_FAILURES) {
      const got = await start(STATIC, from, to, mode, stress);
      const lines = linesOf(got);
      // A case may change what all of them share.
      const wanted = new Map<string[], string[]>();
      if (mode === "test")
        wanted.set(
          BUN,
          from ? linesOf(await start(BUN, from, Math.min(from + lines.length, compared), mode)) : expected,
        );
      if (mode === "test" && !stress && flags.includes("--profile"))
        wanted.set(PLAIN, linesOf(await start(PLAIN, from, from + lines.length, mode)));
      count(mode === "deep" ? "at the end of the stack" : stress ? "with collections" : "cases", lines.length);
      count("searches", Number(got.stderr.match(/(?<=searches: )\d+/g)?.at(-1) ?? 1) - 1);
      if (mode === "test" && !stress) count("reached", new Set(got.stderr.match(/(?<=^owner: .*c)\d+/gm)).size);
      const unstressed = async () => (stress ? linesOf(await start(STATIC, from, to, mode)) : lines);
      for (const [k, line] of lines.entries()) {
        const [id, judge] = [from + k, judgeOf(from + k)];
        if (line === (wanted.get(judge)?.[k] ?? line) || failures++ >= MAX_FAILURES) continue;
        const [a, b] = await Promise.all([judge, STATIC].map(command => start(command, id, id + 1, "tell", stress)));
        const at = linesOf(a).findIndex((line, k) => line !== linesOf(b)[k]);
        // It is right by itself, so this follows from the one before.
        if (at < 0 && (failures > 1 || line === (wanted.get(PLAIN)?.[k] ?? (await unstressed())[k]))) {
          count("unconfirmed");
          continue;
        }
        const pair = [a, b].map(one => linesOf(one)[at] ?? "");
        const column = Math.max(pair[0].split("").findIndex((c, k) => c !== pair[1][k]) - 40, 0);
        report(
          judge === BUN ? "a wrong result" : "another result than without optimizations",
          pair.map(line => at + ": " + line.slice(column, column + 100)).join("\n"),
          id,
        );
      }
      if (!got.status || got.status === "cut") return;
      let [id, complaint] = [from + lines.length, complaintOf(got)];
      if ((id >= compared || mode === "deep") && isEndless(got)) return count("endless");
      // Those run in groups.
      for (let k = id, end = id + 15; mode === "deep" && k <= end; k++)
        if ((await start(STATIC, (id = k), k + 1, mode)).status) break;
      // A search takes any word of the runtime for a reference, and another process has other addresses.
      const recurs = async () => (await start(STATIC, from, id + 1, mode, stress)).stderr.includes("dropped");
      if (/still reachable/.test(complaint) && !((await recurs()) && (await recurs()) && (await recurs())))
        count("unconfirmed");
      else
        report(`${/(?<=fatal: |inspector: ).*/.exec(complaint)?.[0] ?? got.status} (${mode} ${stress})`, complaint, id);
      [from, failures] = [id + 1, failures + 1];
    }
  }
  await compare(0, end, "test");
  const some = below(Math.min(end, plain) || 1);
  if (!failures)
    await compare(some, Math.min(end, plain, some + (flags.includes("--check") ? 100 : 500)), "test", 1 + below(1e6));
  if (!failures) await compare(0, Math.min(end, plain) >> +!process.env.DEEP, "deep");
}

async function checkInferred(n: number, cwd: string) {
  const below = randomFor(seed * 4096 + n);
  const cases = Array.from({ length: 20 + below(40) }, (_, id) => uniqueCase(id, below));
  const [source, flags] = [uniqueProgram(cases, !below(8)), below(4) ? ["--check"] : []];
  writeFileSync(join(cwd, "main.mjs"), source);
  const report = (cause: string, details: string, id = -1) =>
    finding(cause + " in inferred program " + n, [flags, details.slice(0, 700), cases[id]].join("\n"), {
      "main.mjs": source,
      "case.mjs": uniqueProgram(cases.slice(id, id + 1)),
    });
  const wanted = await run([process.execPath, "main.mjs"], { cwd, timeout: 30 });
  if (wanted.status) return count("programs that Bun did not finish", +(wanted.status !== "cut"));
  const built = await build(["main.mjs", "-o", "main", ...flags], { cwd });
  if (built.status) return built.status === "cut" || report("the build fails", built.stderr);
  const got = await run(["./main"], { cwd, timeout: 70 });
  if (got.status === "cut") return;
  count("inferred cases", linesOf(got).length);
  count("classes with destructors", Number(/\d+(?= unique)/.exec(built.stdout) ?? 0));
  if (process.env.INFERRED) (count("cases"), count("reached", +built.stdout.includes(" unique")));
  const id = linesOf(wanted).findIndex((line, k) => line !== linesOf(got)[k]);
  if (id >= 0 || got.status) report(got.status ? "status " + got.status : "a wrong result", complaintOf(got), id);
}

await Promise.all(await startCompilerIn((process.env.BUN_STATIC_COMPILER = directory("compiler"))));
await inParallel(async n => {
  const cwd = directory(String(n));
  n += Number(process.env.PROGRAM ?? 0);
  // Those are quick, so they also fill the end.
  await (process.env.INFERRED || left() < 35 || n % 3 === 2 ? checkInferred : check)(n, cwd);
  if (!process.env.KEEP) rmSync(cwd, { recursive: true });
}, 4);
finish(...(process.env.BUILD_KIND || process.env.INFERRED ? [] : ["searches", "classes with destructors"]));
