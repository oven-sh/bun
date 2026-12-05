// The type of a parameter's default is found while the types of the cycle it's in are being found. A function expression that was
// checked for it then is checked again when its return type is needed.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

const variable = (name: string) =>
  `TS7022: '${name}' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.`;
const returned = (name: string) =>
  `TS7023: '${name}' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`;

const check = async (source: string) => {
  using dir = tempDir("check-cycles-through-parameter-defaults", {
    "a.ts": source,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^a\.ts\((\d+),(\d+)\): error .*$/gm)];
  const sorted = told.sort((x, y) => +x[1] - +y[1] || +x[2] - +y[2] || (x[0] < y[0] ? -1 : 1));
  expect(exitCode).toBe(1);
  return sorted.map(([line]) => line);
};

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  ["call();", "return withDefault(argument);"],
  ["call();", "return withDefault();"],
  ["call();", "return [withDefault(argument)];"],
  ["call();", "let x; for (;;) { x = x ? argument : withDefault(argument); if (x) break; } return x;"],
  ["call();", "const x = withDefault(argument); return x;"],
  ["", "return withDefault(argument);"],
])("%s %s", async (call, body) => {
  const errors = await check(`declare const condition: boolean, argument: any, result: number;
const first = () => { const all = [pair]; return all[0]; };
${call}
const withDefault = (parameter = otherwise()) => result;
function call(a?: any) { ${body} }
const value = first() ?? (() => 1);
function otherwise() { return condition ? value : true; }
const pair = () => [pair, withDefault];
export {};
`);
  expect(errors).toEqual([
    call ? `a.ts(4,22): error ${variable("parameter")}` : `a.ts(4,7): error ${variable("withDefault")}`,
    `a.ts(6,7): error ${variable("value")}`,
    `a.ts(7,10): error ${returned("otherwise")}`,
    `a.ts(8,7): error ${returned("pair")}`,
  ]);
});

const usedBefore = "a.ts(3,15): error TS2448: Block-scoped variable 'withDefault' used before its declaration.";
const unassigned = "a.ts(3,15): error TS2454: Variable 'withDefault' is used before being assigned.";
const loop = "let x; for (;;) { x = x ? argument : withDefault(); if (x) break; } return x;";

test.concurrent.each([
  ["return withDefault();", "first()", true],
  [loop, "first()[0]", true],
  [loop, "first()", false],
])("%s %s through a property", async (body, value, isInCycle) => {
  const errors = await check(`declare const condition: boolean, argument: any;
call();
const alias = withDefault;
function optional() { return condition ? alias : () => 1; }
const first = () => { const all = [last(), ""]; return all; };
const withDefault = (parameter = otherwise()) => 1;
function call(a?: any) { ${body} }
const value = ${value};
function otherwise() { return condition ? value : true; }
class C { v = optional(); m() { return this.v ?? first(); } }
const last = () => new C().m();
export {};
`);
  expect(errors).toEqual([
    usedBefore,
    ...(isInCycle ? [unassigned, `a.ts(4,10): error ${returned("optional")}`] : []),
    `a.ts(5,7): error ${returned("first")}`,
    `a.ts(5,29): error ${variable("all")}`,
    isInCycle ? `a.ts(6,22): error ${variable("parameter")}` : `a.ts(6,7): error ${variable("withDefault")}`,
    `a.ts(8,7): error ${variable("value")}`,
    `a.ts(9,10): error ${returned("otherwise")}`,
    ...(isInCycle ? [`a.ts(10,11): error ${variable("v")}`] : []),
    `a.ts(10,27): error ${returned("m")}`,
    `a.ts(11,7): error ${returned("last")}`,
  ]);
});

// `own` is in a cycle of its own, which is found again when the type of the default is needed.
const variables: [string, [number, string][]][] = [
  ["if (a) return mapped(a); let own = otherwise(a); return own;", [[62, "own"]]],
  ["let own = otherwise(a); if (a) return mapped(a); return own;", [[37, "own"]]],
  [
    "if (a) return mapped(a); let own = otherwise(a); let other = own; return other;",
    [
      [62, "own"],
      [86, "other"],
    ],
  ],
];

test.concurrent.each(
  [["[1, 2, 3].map(q => withDefault(q))", 45] as const, ["pick(q => withDefault(q), 1)", 36] as const].flatMap(
    ([body, arrow]) => variables.map(([block, own]) => [body, block, arrow, own] as const),
  ),
)("%s %s", async (body, block, arrow, own) => {
  const errors = await check(`declare function pick<T>(f: (x: T) => T, x: T): T;
const withDefault = (a: number, parameter = otherwise(a)) => parameter;
start();
const mapped = (a: number) => ${body};
function otherwise(a: number) { ${block} }
function start(a?: number) { return pick(mapped, 1); }
export {};
`);
  expect(errors).toEqual([
    `a.ts(2,7): error ${returned("withDefault")}`,
    `a.ts(2,33): error ${variable("parameter")}`,
    `a.ts(4,7): error ${returned("mapped")}`,
    `a.ts(4,${arrow}): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.`,
    `a.ts(5,10): error ${returned("otherwise")}`,
    ...own.map(([column, name]) => `a.ts(5,${column}): error ${variable(name)}`),
  ]);
});

const recursive = (name: string, callee: string) =>
  `export function ${name}(a: number, { own = ${callee}(1), other = own } = {}) { return a ? own : other; }`;

// While `own` is being resolved, the return type of `last` is asked for again. TypeScript checks the body of `last` again for it and
// finds that `other` is in the cycle as well.
test.concurrent("a default calls a function whose own default calls that function", async () => {
  const errors = await check(`${recursive("first", "last")}
${recursive("last", "last")}
`);
  expect(errors).toEqual([
    `a.ts(1,36): error ${variable("own")}`,
    `a.ts(2,17): error ${returned("last")}`,
    `a.ts(2,35): error ${variable("own")}`,
    `a.ts(2,50): error ${variable("other")}`,
  ]);
});

// With one thread, the check of `a.ts` comes first and asks for `last`. With more, `last` may be checked on its own first.
test.concurrent.each([1, 2, 4, 8])("a ring of defaults over three files with --threads=%d", async threads => {
  using dir = tempDir("check-cycles-through-parameter-defaults", {
    "a.ts": `import { second } from "./b";
import { fourth } from "./c";
${recursive("first", "second")}
${recursive("third", "fourth")}
`,
    "b.ts": `import { third } from "./a";
${recursive("second", "third")}
`,
    "c.ts": `${recursive("last", "last")}
${recursive("fourth", "last")}
`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run(
    [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`],
    String(dir),
    { ...bunEnv, NO_COLOR: "1" },
  );
  const told = [...(stdout + stderr).matchAll(/^[abc]\.ts\(\d+,\d+\): error .*$/gm)].map(([line]) => line);
  expect(told.sort()).toEqual([
    `a.ts(3,36): error ${variable("own")}`,
    `a.ts(4,36): error ${variable("own")}`,
    `b.ts(2,37): error ${variable("own")}`,
    `c.ts(1,17): error ${returned("last")}`,
    `c.ts(1,35): error ${variable("own")}`,
    `c.ts(1,50): error ${variable("other")}`,
    `c.ts(2,37): error ${variable("own")}`,
  ]);
  expect(exitCode).toBe(1);
});
