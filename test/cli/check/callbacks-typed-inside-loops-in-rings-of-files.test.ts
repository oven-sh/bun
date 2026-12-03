// `e => e?.a` gets the type of `e` the first time it is checked: while the loop around it is analyzed, when `[y]` is still `undefined[]`. TypeScript keeps that
// type, so the call is an error once `y` has its final type. The files import one another, and which of them is checked first depends on their sizes and on
// which thread is free. The report must not depend on that.
//
// Where the check of `x.ts` was first, it gave `e` its type and found errors. The check of `y.ts`, the first file of the program, left aside what the check
// of `x.ts` had found, as that found errors, and went through `f` itself. The check of `h.ts` left aside the same and had to find all that the check of
// `y.ts` found. It found the types of the expressions without the type of `e`, gave `e` the final type of `y`, and told the error of the argument a second
// time, about `(e: A | B | undefined) => any`. In `expected-error`, what it found was the type of `y` without the type of `e` in `visit(e)`:
// `value!.visit(..)` was `any`, the error under the directive was gone, and so was the exit code.
//
// Now a check that gives a callback its types while a loop is analyzed only counts if no check of an earlier file can still get there. The file is
// checked again otherwise, after the earlier files.
//
// A check that comes after that one resolves the call around the callback again, as TypeScript does: it stores no signature for a call while a loop is
// analyzed. Such a check gave the callback its types a second time, from the types that were final by then. `call-resolved-again` printed six errors
// on one thread, one of them that `(e: B | undefined) => any` is not assignable to `(e: B | undefined) => any`. Now it finds the types of the first
// check. `callback-outside-a-loop` is the other case: there each check has to give the callback its types for its own inference.
import { afterAll, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../../aot/harness/run";
import { tsc } from "./differential";
import { hasRunner } from "./typescript-go/conformance";

const options = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  types: [],
  skipLibCheck: true,
};

type Types = (name: string, first: number, count: number) => string;
// Types that take long to check: the check of their file gets to what follows them after the other files are done.
const slow: Types = (name, first, count) =>
  `type Repeat${name}<N extends number, A extends 0[] = []> = A["length"] extends N ? A : Repeat${name}<N, [...A, 0]>;\n` +
  Array.from(
    { length: count },
    (_, i) => `export type Slow${name}${i} = Repeat${name}<${Math.max(first - i, 1)}>;\n`,
  ).join("");
// The same lines, and nothing to wait for.
const quick: Types = (name, _, count) => slow(name, 1, count);
// The larger a file is, the earlier its check begins.
const padding = (name: string, elements: number) =>
  `const ${name}0 = 1;\nexport const ${name} = [${Array(elements).fill(`${name}0`).join(", ")}];\n`;

const interfaces = `interface A { a: number; both: string }\ninterface B { b: string; both: number }\n`;
const returnsValue = (name: string) => `export function ${name}() { return class { run() { return value; } }; }\n`;

/** `threads`: the numbers of threads that bring the order about in which the report was wrong. */
type Program = { options: object; roots: string[]; files: Record<string, string>; errors: string[]; threads: number[] };

function programs(types: Types): Record<string, Program> {
  const x = (declarations: string, call: string) => `import "./h";
${interfaces}${declarations}declare const a0: A;
declare const cond: boolean;
declare const num: number;
function f() {
  let x: string | number | boolean | undefined = "";
  let y: A | B | undefined = undefined;
  do {
    y = ${call}[0];
    if (typeof x === "number") { y = (x as Exclude<typeof x, undefined>).zzz; }
    for (const inner of [1]) { if (cond) { x = y?.zzz; } else { y = a0; } }
  } while (cond);
  return cond ? x : y;
}
export const value = f();
`;
  const y = (more: string) => `import { mk } from "./h";\n${more}export function g() { return mk(); }\n`;
  const h = (more: string) =>
    `import "./y";\nimport { value } from "./x";\n${types("", 200, 4)}${more}${returnsValue("mk")}`;
  // The errors are those of TypeScript 7.1.
  const toldOnce = (line: number, column: number, parameter: string) => [
    `x.ts(${line},5): error TS2322: Type 'unknown' is not assignable to type 'A | B | undefined'.`,
    `x.ts(${line},${column}): error TS2345: Argument of type '(e: undefined) => any' is not assignable to parameter of type '${parameter}'.`,
    `x.ts(${line},${column + 8}): error TS2339: Property 'a' does not exist on type 'never'.`,
    `x.ts(${line + 2},51): error TS2339: Property 'zzz' does not exist on type 'A | B'.`,
  ];
  const mapCallback = "(value: A | B | undefined, index: number, array: (A | B | undefined)[]) => any";

  // `y` gets its type from `visit(e)`, whose `e` gets its type while the loop is analyzed. `isCalled`: `h.ts` and `y.ts` call `f`, and no constant has
  // what it returns.
  const expected = (directive: string, isCalled = false): Record<string, string> => ({
    "e.ts": `import { value2 } from "./x";\nexport const ev = value2;\n${types("E", 150, 14)}`,
    "h.ts":
      `import "./y";\nimport { ${isCalled ? "f" : "value"} } from "./x";\n${types("", 200, 12)}${padding("hp", 600)}` +
      `// @ts-expect-error\nexport function helper() { return (0 as any as number).nope; }\n` +
      `${directive}export const probe: string = ${isCalled ? "f(0)" : "value"}!.visit(undefined as never);\n`,
    "q.ts": `import { helper } from "./h";\nexport const qv = helper();\n`,
    "x.ts": `import { helper } from "./h";
export interface A { a: number; both: string }
declare const a0: A;
declare const cond: boolean;
declare function wrap<T, O extends { visit(e: T): void }>(list: T[], o: O): O;
${isCalled ? "export function f(p: string | number)" : "function f()"} {
  let y = undefined;
  do {
    y = wrap([y, a0], { visit(e) { return e; } });
  } while (cond);
  return y;
}
${isCalled ? "" : "export const value = f();\n"}function f2() { return helper(); }
export const value2 = f2();
`,
    "y.ts": isCalled
      ? `import "./h";\nimport "./e";\nimport { f } from "./x";\n${types("Y", 150, 8)}declare const v: string | number;\nexport const keep = f(v) ? v : 0;\n`
      : `import "./h";\nimport "./e";\nimport { value } from "./x";\nexport const keep = value;\n${types("Y", 150, 8)}`,
  });

  // Five files, of which the last two are the largest. Their checks begin first and ask for `value`.
  const ring = (g: string, declarations: string, body: string): Record<string, string> => ({
    "y.ts": `import { mk } from "./h";\nexport function g() { return ${g}; }\n${padding("yp", 30)}`,
    "h.ts": `import "./y";\nimport { value } from "./x";\n${returnsValue("mk")}${padding("hp", 500)}`,
    "x.ts":
      `import "./h";\n${interfaces}${declarations}declare const a0: A;\ndeclare const b0: B;\nfunction f() {\n` +
      `  let x: string | number | boolean | undefined = "";\n  let y: A | B | undefined = undefined;\n` +
      `  for (const it of [1, 2]) {\n${body}  }\n  return [x, y];\n}\nexport const value = f();\n${padding("xp", 100)}`,
    "z.ts": `import { value } from "./x";\n${returnsValue("zz")}${padding("zp", 1500)}`,
    "s.ts": padding("sp", 1200),
  });

  return {
    "call-first": {
      options: { ...options, declaration: true },
      roots: ["x.ts"],
      files: { "y.ts": y(""), "h.ts": h(""), "x.ts": x("", "[y].map(e => e?.a)") },
      errors: toldOnce(11, 17, mapCallback),
      threads: [2, 2, 2, 4],
    },
    // The second function has the types of its parameters written, so only the first one is told.
    "written-types-beside-the-callback": {
      options: { ...options, declaration: true },
      roots: ["x.ts"],
      files: {
        "y.ts": y(""),
        "h.ts": h(""),
        "x.ts": x(
          "declare global { interface Array<T> { each2<U>(f: (e: T) => U, g: (x: T) => void): U[]; } }\n",
          "[y].each2(e => e?.a, (x: undefined) => {})",
        ),
      },
      errors: toldOnce(12, 19, "(e: A | B | undefined) => unknown"),
      threads: [2, 2, 2, 4],
    },
    // `z.ts` comes after `x.ts` and is checked first. The check of `x.ts` itself is the one that leaves aside what it found.
    "later-file-first": {
      options: { ...options, declaration: true },
      roots: ["x.ts", "z.ts", "s.ts"],
      files: {
        "y.ts": y(padding("yp", 180)),
        "h.ts": h(padding("hp", 250)),
        "x.ts": x("", "[y].map(e => e?.a)"),
        "z.ts": `import { value } from "./x";\n${padding("zp", 500)}${returnsValue("zz")}`,
        "s.ts": types("2", 300, 12) + padding("sp", 100),
      },
      errors: toldOnce(11, 17, mapCallback),
      threads: [2, 2, 2, 4],
    },
    // No declarations are asked for here. The error is under the line that expects the one in `helper`.
    "expected-error": {
      options,
      roots: ["x.ts", "q.ts"],
      files: expected(""),
      errors: [`h.ts(20,14): error TS2322: Type 'A | undefined' is not assignable to type 'string'.`],
      threads: [2, 2, 2, 3, 8, 8, 8],
    },
    "two-expected-errors": {
      options,
      roots: ["x.ts", "q.ts"],
      files: expected("// @ts-expect-error\n"),
      errors: [],
      threads: [],
    },
    // Nothing is to tell here, and both directives apply. Two files call `f`.
    "called-from-two-files": {
      options,
      roots: ["x.ts", "q.ts"],
      files: expected("// @ts-expect-error\n", true),
      errors: [],
      threads: [],
    },
    // `z.ts` and `s.ts` are the largest files and ask for `value` first. The callback is in a loop in a loop.
    "callback-in-two-loops": {
      options: { ...options, declaration: true },
      roots: ["x.ts", "z.ts", "s.ts"],
      files: ring(
        "mk()",
        "declare function pick<T, R>(l: T[], f: (e: T) => R): R;\n",
        `    y = pick([y], e => e?.both);\n    for (const k of [y]) { y = k ?? a0; }\n    x = y?.both;\n`,
      ),
      errors: [
        `x.ts(11,15): error TS2322: Type 'A | B | undefined' is not assignable to type 'undefined'.`,
        `x.ts(11,27): error TS2339: Property 'both' does not exist on type 'never'.`,
      ],
      threads: [],
    },
    // `y.ts` does not ask for `value`, so `h.ts` is the first file whose check gets to the callbacks. The check of `x.ts` resolves both calls again.
    "call-resolved-again": {
      options: { ...options, declaration: true },
      roots: ["x.ts", "z.ts", "s.ts"],
      files: ring(
        "1",
        "declare function two<T, U>(l: T[], f: (e: T) => U, g: (u: U) => T): T;\n",
        `    y = two([y], e => { const k = e; return k?.a; }, function (e) { return e?.a; });
    if (y) { x = y.both; }
    x = two([y], e => e, e => e ?? a0);
    y = y ?? b0;
    for (const k of [y]) { y = k ?? a0; }
`,
      ),
      errors: [
        `x.ts(11,14): error TS2322: Type 'B | undefined' is not assignable to type 'undefined'.`,
        `x.ts(11,48): error TS2339: Property 'a' does not exist on type 'never'.`,
        `x.ts(13,5): error TS2322: Type 'B | undefined' is not assignable to type 'string | number | boolean | undefined'.`,
        `x.ts(13,31): error TS2322: Type 'A | B' is not assignable to type 'B | undefined'.`,
      ],
      threads: [],
    },
    // Each of the two callbacks has a callback in it.
    "callback-in-a-callback": {
      options: { ...options, declaration: true },
      roots: ["x.ts"],
      files: {
        "y.ts": `import { mk } from "./h";\n${types("Y", 150, 2)}export function g() { return mk(); }\n`,
        "h.ts": h(""),
        "x.ts": `import "./h";
${interfaces}declare function idf<T>(x: T): T;
declare const a0: A;
declare const cond: boolean;
declare const num: number;
function f() {
  let x: string | number | boolean | undefined = "";
  let y: A | B | undefined = undefined;
  for (let i = 0; i < num; i++) {
    y = [y].filter(e => [e].map(z => z?.a)[0])[0];
    x = x ? 1 : "";
    y = [y].some(e => idf(e)?.a) ? y : a0;
    for (const inner of [1]) { if (cond) { x = y?.zzz; } else { y = a0; } }
    if (typeof x === "number") { y = (x as Exclude<typeof x, undefined>).zzz; }
  }
  return cond ? x : y;
}
export const value = f();
`,
      },
      errors: [
        `x.ts(12,41): error TS2339: Property 'a' does not exist on type 'A | B'.`,
        `x.ts(14,31): error TS2339: Property 'a' does not exist on type 'A | B'.`,
        `x.ts(15,51): error TS2339: Property 'zzz' does not exist on type 'A | B'.`,
        `x.ts(16,74): error TS2339: Property 'zzz' does not exist on type 'number'.`,
      ],
      threads: [2, 2, 2, 8],
    },
    // No loop: the rule does not apply, and the check of `w.ts` gives `e` its type for its own inference.
    "callback-outside-a-loop": {
      options,
      roots: ["w.ts"],
      files: {
        "x.ts": `declare function check<T>(v: unknown, f: (e: T) => T): v is T;\nexport function isNum(x: unknown) { return check(x, e => 1); }\n`,
        "w.ts": `import { isNum } from "./x";\ndeclare const v: unknown;\nif (isNum(v)) { v.toFixed(); }\n`,
      },
      errors: [`w.ts(3,17): error TS18046: 'v' is of type 'unknown'.`],
      threads: [],
    },
  };
}

const tree = (all: Record<string, Program>, lib: string) =>
  Object.fromEntries(
    Object.entries(all).map(([name, { options, roots, files }]) => [
      name,
      { "tsconfig.json": JSON.stringify({ compilerOptions: { ...options, lib: [lib] }, files: roots }), ...files },
    ]),
  );
// The order of the checks is brought about by timing in `slow`, and by the runner in `quick`. The runner checks a program once for each order, and that
// takes less time with a small library.
const dir = tempDir("check-callbacks-typed-inside-loops", {
  slow: tree(programs(slow), "esnext"),
  quick: tree(programs(quick), "es5"),
});
afterAll(() => dir[Symbol.dispose]());
const env = { ...bunEnv, NO_COLOR: "1" };

async function check(cwd: string, threads: number) {
  const { stdout, exitCode } = await run(
    [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."],
    cwd,
    env,
  );
  return { errors: stdout.split("\n").filter(line => line.includes("error TS")), exitCode };
}

const all = Object.entries(programs(quick));

test.concurrent.each(all)("%s: one thread reports what TypeScript reports", async (name, { errors }) => {
  expect(await check(join(String(dir), "quick", name), 1)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
});

test.concurrent.each(all.filter(([, { threads }]) => threads.length))(
  "%s: more threads report the same",
  async (name, { errors, threads }) => {
    for (const result of await Promise.all(threads.map(count => check(join(String(dir), "slow", name), count)))) {
      expect(result).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
    }
  },
);

// The runner checks each program on one thread, with its files queued in every order that it can queue them in.
test.concurrent.skipIf(!tsc || !hasRunner)("every order of the files reports the same", async () => {
  const { stdout, exitCode } = await run(
    [
      bunExe(),
      "check",
      "--run-typescript-tests",
      "--file-orders",
      `--lib=${dirname(tsc!)}`,
      `--root=${join(String(dir), "quick")}`,
      `--threads=${availableParallelism()}`,
      ...all.map(([name]) => name),
    ],
    undefined,
    env,
  );
  // Three files can be queued in four orders, five files in ten, and two files in two.
  expect(stdout.split("\n").filter(line => line)).toEqual(["74 orders"]);
  expect(exitCode).toBe(0);
});
