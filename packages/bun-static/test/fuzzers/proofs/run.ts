// Looks for flows that the proofs about a program in parts miss: bun test/fuzzers/proofs/run.ts <first seed> <programs> [jobs]
//
// A case makes a value, and takes it on a journey through containers, calls and hooks (journeys.txt). It reads the value at the end, when its
// maker is long gone, or changes it there and reads it at the start. One unknown step may hide a mistake about another, so journeys are short,
// and each program has only some of the steps. The seed also picks the build: with BUN_STATIC_DOUBT or not, with a profile or not,
// as a module or as a sloppy script, with records or not, and with the checks for the time limits of node:vm or not.
//
// WEBS=1 takes the cases from webs.ts instead, PIPES=1 from pipes.ts, and likewise SURPRISES, TEXTS and ESCAPES.
// DECLARED=1 builds with all the annotations that hold for the run that is compared.
// KINDS="owned moved" tries owned fields, with those cases that the build does not refuse.
// STEPS names a file with the only steps to try, as steps.txt. REDUCE is how many findings to make small.

import { readFileSync, writeFileSync } from "node:fs";
import { propose } from "../../../src/parts/proposals";
import { firstDifference, run, scratch } from "../parts/batch";
import { randomFrom } from "../parts/programs";
import { edited, reductions, type Edit } from "../parts/syntax";
import { discover } from "./discover";
import { escape } from "./escapes";
import { pipe } from "./pipes";
import { surprise } from "./surprises";
import { SHARED, text as ownedText } from "./texts";
import { web } from "./webs";

const SECTIONS = new Map(
  readFileSync(`${import.meta.dir}/journeys.txt`, "utf8")
    .replace(/^#.*/gm, "")
    .split(/^\[(?=[a-z> ]+\]$)/m)
    .slice(1)
    .map(text => [
      text.split("]")[0],
      text
        .slice(text.indexOf("\n"))
        .trim()
        .split(/\s*[¦\n]\s*/)
        // Known mistakes hide the others.
        .filter(step => !process.env.SKIP || !new RegExp(process.env.SKIP).test(step)),
    ]),
);
const MOVES = [...SECTIONS.keys()].filter(name => name.includes(">")).map(name => [name, ...name.split(/ ?> ?/)]);
const CASES = Number(process.env.CASES ?? 250);

export function casesOf(seed: number) {
  const random = randomFrom(seed);
  const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
  const share = pick([0.05, 0.2, 0.5, 1]);
  const sections = new Map(
    [...SECTIONS].map(([name, all]) => [name, name === "shapes" ? all : all.filter((_, n) => !n || random() < share)]),
  );
  const { WEBS, PIPES, SURPRISES, TEXTS, ESCAPES, STEPS } = process.env;
  const other = WEBS ? web : PIPES ? pipe : SURPRISES ? surprise : ESCAPES ? escape : TEXTS && ownedText;
  const isShort = STEPS || seed & 16;
  if (STEPS)
    sections.set(
      "same",
      readFileSync(STEPS, "utf8")
        .trim()
        .split(/\s*[¦\n]\s*/),
    );
  else if (isShort && !other) sections.set("same", discover(random, 30_000));
  // A mistake at the top level would hide all the others.
  if (STEPS)
    sections.set(
      "shapes",
      sections.get("shapes")!.filter(shape => !shape.includes("return [first, middle]")),
    );
  let steps = 0;
  return Array.from({ length: CASES }, (_, index) => {
    const [shape, kind] = [
      pick(sections.get("shapes")!),
      pick((process.env.KINDS ?? "object object object array array function map primitive text text").split(" ")),
    ];
    let top = "";
    function step(section: string, from: string, to: string) {
      const all = sections.get(section)!;
      const [code, declarations = ""] = (
        STEPS && section === "same" ? all[(seed * CASES + index) % all.length] : pick(all)
      )
        .replace(/\$(?!{)/g, `_${++steps}`)
        .split(" ⇒ ")
        .reverse();
      top += declarations && declarations + "\n";
      return (code[0] === "{" ? `let B; ${code}\n` : `const B = ${code};\n`)
        .replace(/\bA\b/g, from)
        .replace(/\bB\b/g, to);
    }
    const [route, wrappers] = [[] as string[], [] as string[]];
    for (let left = pick(isShort ? [1] : [0, 1, 1, 2, 2, 3, 5]); left-- > 0 || wrappers.length;) {
      if (kind === "text" && !STEPS && !wrappers.length && random() < 0.7) {
        route.push("derived");
        continue;
      }
      if (left >= 0 && (isShort || random() < 0.4)) {
        route.push(shape.startsWith("async") && !STEPS && random() < 0.6 ? "later" : "same");
        continue;
      }
      const wraps = !wrappers.length || (left >= 0 && random() < 0.3);
      const [name, from, to] = pick(MOVES.filter(([, from]) => from === (wraps ? "" : wrappers.at(-1))));
      (route.push(name), from && wrappers.pop(), to && wrappers.push(to));
    }
    const travel = (names: string[], from: string, to: string) =>
      names.map((name, n) => step(name, n ? to + n : from, n + 1 < names.length ? to + (n + 1) : to)).join("") ||
      `const ${to} = ${from};\n`;
    const cut = pick([route.length, Math.floor(random() * (route.length + 1))]);
    const read = (name: string) => `{ ${step(`${kind} reads`, name, "seen")}out += seen + ";"; }\n`;
    const expand = (text: string): string => text.replace(/\b[A-Z]{4,}\b/g, name => parts[name]());
    const parts: Record<string, () => string> = {
      BIRTH: () => step(kind, "", "first"),
      STEPS: () => travel(route.slice(0, cut), "first", "middle"),
      ONWARD: () => travel(route.slice(cut), "middle", "last"),
      FIRST: () => read("first"),
      LAST: () => read("last"),
      // The profile may not have seen it.
      CHANGE: () => `${pick(["", "if (n > 999) "])}{ ${step(`${kind} changes`, "last", "_")}}\n`,
      HEAD: () => expand("BIRTH STEPS"),
      TAIL: () => expand("ONWARD LAST"),
      BOTH: () => expand(pick(["CHANGE FIRST", "FIRST CHANGE FIRST", "out += first === last;"])),
    };
    const body = other ? other(random) : expand(shape);
    // A solver may merge what has the same key.
    const text = (top + body)
      .replace(/\b([hijkmpqr])§/g, seed & 8 ? "$1$1" : "$&")
      .replaceAll('"k" + "§"', seed & 8 ? '"k" + "k"' : "$&");
    return text.replaceAll("§", () => INDEX);
  });
}
/** Stands for the number of a case in its names. */
const INDEX = "$N";
/** Its arguments are the first case, and the first value of "n". */
export const programOf = (
  cases: string[],
  seed: number,
  rounds: (n: number) => number,
) => `${seed & 32 ? 'const { writeSync } = require("node:fs");' : '// @bun\nimport { writeSync } from "node:fs";'}
let out = "", count = 0, fuel = 0, late = false;
function report(text) { out = (late ? out : "") + text + count + ";"; }
function noise(n, k = 3) { const o = [{ a: -n }, [k, k], () => k, "noise" + k]; return (k && noise(n, k - 1)) + o[0].a + o[1][0] + o[2]() + o[3].length; }
${cases.map((text, n) => text.replaceAll(INDEX, `${n}`)).join("\n\n")}
${seed % 3 ? "" : 'if (process.argv[2] === "node:vm") process.exit();'}
${process.env.TEXTS ? SHARED : ""}
async function settle() { for (let k = 0; k < 20; k++) await 0; }
const [from, start] = process.argv.slice(2).map(Number);
${cases
  .map(
    (text, n) => `async function case${n}() {
  for (let n = start; n < (start ? start + 4 : ${rounds(n)}); n++) try { ${text.includes("async function run") ? "await " : ""}run${n}((late = !!start) ? n : n % 900); } catch (error) { out += error?.name; }
}`,
  )
  .join("\n")}
(async () => { for (const f of [${cases.map((_, n) => `case${n}`)}].slice(from)) (out = ""), (count = fuel = 30), /^/.test(""), await f(), await settle(), writeSync(1, start ? out.replaceAll("\\n", "") + "\\n" : "\\n"); })();
`;

interface Finding {
  what: string;
  /** Of the case. */
  n: number;
}
const [OWNS, OWNERS] = [/owned|moved/.test(process.env.KINDS!), `${import.meta.dir}/owners.txt`];
async function accepted(seed: number, cases: string[]): Promise<string[]> {
  using directory = scratch();
  const [source, exe] = [seed & 32 ? "main.cjs" : "main.mjs", "exe"].map(directory.file);
  const program = programOf(
    cases.map(text => "//CASE\n" + text),
    seed,
    roundsOf,
  );
  writeFileSync(source, program);
  const flags = [...flagsOf(seed), "--signatures", OWNERS];
  const { errors } = await run(
    [process.execPath, `${import.meta.dir}/../../../cli.ts`, source, "-o", exe, ...flags],
    {},
    600,
  );
  let last = -1;
  const numbers = program.split("\n").map(line => (last += +(line === "//CASE")));
  const refused = new Set(errors.matchAll(/js:(\d+):\d+: (Out|Inn)er/g).map(([, line]) => numbers[+line - 1]));
  return refused.size
    ? accepted(
        seed,
        cases.filter((_, n) => !refused.has(n)),
      )
    : cases;
}
const flagsOf = (seed: number) => [
  "--sealed",
  ...(seed & 32 ? [] : ["--no-bundle"]),
  ...(seed % 3 ? [] : ["--with", "records"]),
];
const roundsOf = (n: number) => [3, 40, 400, 1200][n % 4];
async function test(seed: number, cases: string[], rounds = roundsOf): Promise<Finding[]> {
  using directory = scratch();
  const [source, exe, profile] = [seed & 32 ? "main.cjs" : "main.mjs", "exe", "profile"].map(directory.file);
  /** A line for each case, or why it has ended the process. */
  async function linesOf(cmd: string[], start: number, seconds: number) {
    const lines: string[] = [];
    while (lines.length < cases.length) {
      const { out, errors, code } = await run([...cmd, `${lines.length}`, `${start}`], {}, seconds);
      lines.push(...out.split("\n").slice(0, -1));
      if (code || lines.length < cases.length)
        lines.push(
          `exit ${code}: ${errors
            .replace(/^=+[^]*panic/, "")
            .slice(0, 300)
            .trim()}`,
        );
      // It has not got past the top level.
      if (code && lines.length > 3 && new Set(lines.slice(-4)).size === 1) return lines.slice(0, -3);
      if (lines.filter(line => line.startsWith("exit")).length > (code === 137 ? 5 : 100)) break;
    }
    return lines;
  }
  writeFileSync(source, programOf(cases, seed, rounds));
  const expected = await linesOf([process.execPath, source], 998, 5);
  if (expected.every(line => line.startsWith("exit"))) return [{ what: `Bun fails: ${expected[0]}`, n: -1 }];
  const isSkipped = (n: number) => expected[n]?.startsWith("exit") ?? true;
  writeFileSync(
    source,
    programOf(
      cases.map((text, n) => (isSkipped(n) ? `function run${INDEX}() {}` : text)),
      seed,
      rounds,
    ),
  );

  const env = { BUN_STATIC_DOUBT: `${seed & 1}`, ...(seed & 2 && seed & 8 && { BUN_STATIC_PLAN_ALL: "" }) };
  const flags = [...flagsOf(seed), ...(seed & 4 ? ["--check"] : []), ...(process.env.FLAGS?.split(" ") ?? [])];
  if (OWNS) flags.push("--signatures", OWNERS);
  if (process.env.DECLARED) {
    const [cli, rows, rules] = [
      [process.execPath, `${import.meta.dir}/../../../cli.ts`],
      ...["rows", "rules"].map(directory.file),
    ];
    await run([...cli, source, "-o", exe, ...flags, "--observe", rows], {}, 600);
    for (const start of [0, 998]) await linesOf([exe], start, 30);
    writeFileSync(rules, propose(rows, true));
    flags.push("--signatures", rules);
  }
  for (const more of seed & 2 || process.env.ESCAPES ? ["--record", "--profile"].map(flag => [flag, profile]) : [[]]) {
    const cli = [process.execPath, process.env.COMPILER ?? `${import.meta.dir}/../../../cli.ts`, source, "-o", exe];
    const { code, errors } = await run([...cli, ...flags, ...more], more[0] === "--record" ? {} : env, 600);
    if (code) return [{ what: `the build fails: ${errors.slice(0, 900)}`, n: -1 }];
    if (more[0] === "--record") await linesOf([exe], 0, 30);
  }
  return (await linesOf([exe], 998, 20)).flatMap((line, n) =>
    line === expected[n] || (n < Math.max(cases.length, expected.length) && isSkipped(n))
      ? []
      : { what: line.startsWith("exit") ? line : firstDifference(expected[n], line), n },
  );
}

/** Many candidates share a build. Each keeps what ends its loops. */
async function reduce(seed: number, text: string, rounds: number) {
  const failing = async (texts: string[]) =>
    (await test(seed, texts, () => rounds)).map(({ n }) => n).filter(n => texts[n]);
  function isValid(edits: Edit[]) {
    try {
      const other = edited(text, edits);
      const isDeclared = (name: string) =>
        new RegExp(`(let|const|function|class|[(,]) ?${RegExp.escape(name)}(?=[ ;(]|[^(;]*\\) (=>|{)|\\] of)`).test(
          other,
        );
      return (
        other.match(/\b[vCD]\d+_\$N/g)?.every(isDeclared) !== false &&
        new Function(`"use strict"; ${other}; return run${INDEX};`)()
      );
    } catch {}
  }
  const hopeless = new Set<string>();
  const nameOf = ([start, end, other]: Edit) => text.slice(Math.max(0, start - 8), end + 4) + other;
  for (const limit = performance.now() + 240e3; performance.now() < limit;) {
    const kept = [...text.matchAll(/ ?if \(--fuel < 0\) throw 0; ?|(?<=for \()let k.*?k\+\+|(?<=for \(;;\)).*?yield/g)];
    const isSafe = ([start, end, other]: Edit) =>
      other.includes("--fuel") ||
      /^[^;]*(for \(|function|=>)/.test(text.slice(start, end)) ||
      kept.every(m => start < m.index - 2 || start >= m.index + m[0].length);
    const edits = [
      ...reductions(text)
        .values()
        .filter(e => !hopeless.has(nameOf(e)) && isSafe(e) && isValid([e]))
        .take(150),
    ];
    if (!edits.length) break;
    const good = (await failing(edits.map(e => edited(text, [e])))).map(n => edits[n]);
    for (const e of edits) if (!good.includes(e)) hopeless.add(nameOf(e));
    const apart: Edit[] = [];
    for (const e of good)
      if (apart.every(([start, end]) => e[1] <= start || e[0] >= end) && isValid([...apart, e])) apart.push(e);
    const texts = apart
      .flatMap((_, n) => [apart.slice(0, n + 1), apart.filter(() => Math.random() < 0.7)])
      .filter(isValid)
      .map(some => edited(text, some));
    const more = apart.length > 1 ? (await failing(texts)).map(n => texts[n]) : [];
    text = more.reduce((a, b) => (b.length < a.length ? b : a), texts[0] ?? text);
  }
  return text;
}

if (import.meta.main) {
  const [first, count, jobs = 4] = process.argv.slice(2).map(Number);
  const seeds = Array.from({ length: count }, (_, n) => first + n).values();
  let [total, tried, toReduce] = [0, 0, Number(process.env.REDUCE ?? 0)];
  async function work() {
    for (const seed of seeds) {
      const cases = OWNS ? await accepted(seed, casesOf(seed)) : casesOf(seed);
      tried += cases.length;
      const findings = (await test(seed, cases)).sort((a, b) => cases[a.n]?.length - cases[b.n]?.length);
      for (const [rank, { what, n }] of findings.entries()) {
        const text = !rank && cases[n] && toReduce-- > 0 ? await reduce(seed, cases[n], roundsOf(n)) : (cases[n] ?? "");
        (total++, console.log(`## seed ${seed}: ${what}\n${text.replaceAll(INDEX, `${n}`)}\n`));
      }
    }
  }
  await Promise.all(Array.from({ length: jobs }, work));
  console.log(`${total} findings in ${tried} cases`);
  process.exitCode = +!!total;
}
