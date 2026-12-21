// A call can be resolved a second time inside its own resolution: its contextual type comes from the call around it, which checks its arguments. Since
// TypeScript 7.1 that second resolution skips the constraints of the type parameters if the call has one candidate, so it can accept a call that the
// first one refuses, and it assigns the signature first. `resolveCall` assigns the signature of a call that no candidate accepts itself, before it
// reports: that candidate has the constraint as its type argument, and every later request gets it. The checker kept the signature that the second
// resolution had stored, so a name that the call narrows got the type that a call without an error gives it.
import { describe, expect, test } from "bun:test";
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
};

// `request` does not fit the constraint of `has`. With `object` as the type argument, the predicate narrows it to `never`.
const asserted = `type Filter<T, U> = T extends U ? T : never;
declare function has<T extends object>(x: T): x is Filter<T, { id: unknown }>;
declare function ok(value: unknown): asserts value;
declare const request: { id: number } | { method: string } | undefined;
`;
const refused = (at: string, source = "{ id: number; } | { method: string; } | undefined") =>
  `(${at}): error TS2345: Argument of type '${source}' is not assignable to parameter of type 'object'.`;
const missing = (at: string) => `(${at}): error TS2339: Property 'id' does not exist on type 'never'.`;

// `r` does not fit the constraint either. With `object` as the type argument, the predicate narrows it to `{ a: 1 }`, and nothing is wrong with `r.a`.
const guarded = (declaration: string, statement: string) =>
  `declare function has<T extends object>(x: T): x is T;
${declaration}
declare let r: { a: 1 } | undefined;
export const f = () => {
  ${statement}
  return r.a;
};`;

// The argument of `need` does not fit the constraint, and refers to what the call is a part of. Until the call fails it has the signature that the
// resolution inside it chose, and the types that are stored meanwhile are made of it: those of `v`, `a`, `C` and `f`. Every later request gets them.
const need = `declare function need<T extends Record<string, number | object>>(x: T): T;\n`;
const text = (at: string) => `(${at}): error TS2322: Type 'string' is not assignable to type 'number | object'.`;
const nope = (at: string, type = "{ readonly self: ...; bad: string; }") =>
  `(${at}): error TS2339: Property 'nope' does not exist on type '${type}'.`;
const caller = `type Caller<D> = { [K in keyof D]: D[K] extends { bad: string } ? (i: number) => void : () => void };
declare function caller<D>(d: D): Caller<D>;
`;
const cyclic = (at: string) => `(${at}): error TS2322: Type '() => ...' is not assignable to type 'number'.`;

// Each program, and what TypeScript 7.1 reports for it.
const programs: Record<string, [source: string, errors: string[]]> = {
  // The return type of the function is inferred before the statement is checked: the walk back from the returned expression is the first to
  // resolve `has(request)`.
  "an arrow function": [
    `${asserted}export const f = () => {\n  ok(has(request));\n  return request.id;\n};`,
    [refused("6,10"), missing("7,18")],
  ],
  "a function expression that is an argument": [
    `${asserted}declare function run(name: string, callback: () => unknown): void;\nrun("x", function () {\n  ok(has(request));\n  return request.id;\n});`,
    [refused("7,10"), missing("8,18")],
  ],
  "a function declaration that is called earlier": [
    `${asserted}export const early = g();\nexport function g() {\n  ok(has(request));\n  return request.id;\n}`,
    [refused("7,10"), missing("8,18")],
  ],
  "a getter of an object literal": [
    `${asserted}export const o = {\n  get g() {\n    ok(has(request));\n    return request.id;\n  },\n};`,
    [refused("7,12"), missing("8,20")],
  ],
  "a method that is called earlier": [
    `${asserted}export const early = new (class {\n  m() {\n    ok(has(request));\n    return request.id;\n  }\n})().m();`,
    [refused("7,12"), missing("8,20")],
  ],
  "an assertion that is a method": [
    `${asserted}declare const assert: { ok(value: unknown): asserts value };\nexport const f = () => {\n  assert.ok(has(request));\n  return request.id;\n};`,
    [refused("7,17"), missing("8,18")],
  ],
  "the call on the right of `&&`": [
    `${asserted}declare const other: boolean;\nexport const f = () => {\n  ok(other && has(request));\n  return request.id;\n};`,
    [refused("7,19"), missing("8,18")],
  ],
  // `request` is `never` at the second call, which fits every constraint.
  "the same assertion twice": [
    `${asserted}export const f = () => {\n  ok(has(request));\n  ok(has(request));\n  return request.id;\n};`,
    [refused("6,10"), missing("8,18")],
  ],
  // `f` returns `never`, which is assignable to `string`.
  "the narrowed name is returned": [
    `${asserted}export const f = () => {\n  ok(has(request));\n  return request;\n};\nexport const r: string = f();`,
    [refused("6,10")],
  ],
  // The message of the failed call prints the type of `f`, which asks for its return type again while the call reports. The walk back from
  // `return request` that this starts reads the signature of the call, and what it finds becomes the return type.
  "the type of the narrowed name mentions the function": [
    `declare function has<T extends { g: () => { id: number } }>(x: T): x is T & { ok: true };
declare function ok(value: unknown): asserts value;
declare const request: { g: typeof f } | undefined;
export const f = () => {
  ok(has(request));
  return request;
};
export const r: string = f();`,
    [
      "(5,10): error TS2345: Argument of type '{ g: () => { g: () => { id: number; }; } & { ok: true; }; } | undefined' is not assignable to parameter of type '{ g: () => { id: number; }; }'.",
      "(8,14): error TS2322: Type '{ g: () => { id: number; }; } & { ok: true; }' is not assignable to type 'string'.",
    ],
  ],
  "an argument of a call": [
    guarded("declare function use(x: unknown): void;", "use(has(r) || (r = { a: 1 }));"),
    [refused("5,11", "{ a: 1; } | undefined")],
  ],
  "an argument of `new`": [
    guarded("declare class Use { constructor(x: unknown); }", "new Use(has(r) || (r = { a: 1 }));"),
    [refused("5,15", "{ a: 1; } | undefined")],
  ],
  "a substitution of a tagged template": [
    guarded(
      "declare function tag(strings: TemplateStringsArray, x: unknown): void;",
      "tag`${has(r) || (r = { a: 1 })}`;",
    ),
    [refused("5,13", "{ a: 1; } | undefined")],
  ],
  "an argument of a decorator": [
    guarded(
      "declare function mark(x: unknown): (target: new () => object, context: ClassDecoratorContext) => void;",
      "@mark(has(r) || (r = { a: 1 })) class C {}",
    ),
    [refused("5,13", "{ a: 1; } | undefined")],
  ],
  // The statement is checked first in these, and nothing resolves the call of `has` a second time.
  "an annotated return type": [
    `${asserted}export function g(): unknown {\n  ok(has(request));\n  return request.id;\n}`,
    [refused("6,10"), missing("7,18")],
  ],
  "statements of the file": [`${asserted}ok(has(request));\nrequest.id;`, [refused("5,8"), missing("6,9")]],
  // `found` is read first, so the call is resolved while the loop is analyzed, with the type that the loop has collected for `n` so far. The
  // initializer of `v` hides the loop from the resolution inside, which stores its signature. The next resolution of the call fails the same way.
  "a call that reads the type that a loop has collected so far": [
    `type Filter<T, U> = T extends U ? T : never;
declare function has<T extends object, U, P extends Record<string, unknown>>(x: T, y: U, probe: P): x is Filter<T, { id: U }>;
declare const request: { id: number } | { id: string } | { method: string } | undefined;
declare const again: boolean;
export function f() {
  let found: boolean | undefined = undefined;
  let n: string | number = 0;
  while (again) {
    if (found) {}
    const v = (found = has(request, n, { get self() { return v; } }));
    if (v) { request.id; }
    if (again) n = "s";
  }
  return found;
}`,
    [refused("10,28", "{ id: number; } | { id: string; } | { method: string; } | undefined"), missing("11,22")],
  ],

  // The type of `a` is the one that the resolution inside computed. The default is compared with the type that the check of the parameter got.
  "defaults of parameters that refer to them": [
    `declare function need<T extends () => number>(x: T): T;
export function f(a = need(() => a)) { return a; }
export const g = function (a = need(() => a)) { return a; };
export class C { m(a = need(() => a)) { return a; } constructor(public p = need(() => p)) {} }`,
    [cyclic("2,34"), cyclic("3,43"), cyclic("4,35"), cyclic("4,87")],
  ],
  // An object literal keeps the type of a member that was stored first, because the type of `v` is made of it.
  "a member of an object literal": [
    `${need}export const v = { c: need({ get self() { return v.c; }, bad: "x" }) };\ntype V = typeof v.c;\nexport function f(c: V) { c.nope; }`,
    [text("2,58"), nope("4,29")],
  ],
  "a member that a mapped type reads": [
    `${need}${caller}export const v = { c: need({ get self() { return v.c; }, bad: "x" }) };\ncaller(v).c(1);`,
    [text("4,58")],
  ],
  "an element of a tuple in a member": [
    `${need}${caller}export const v = { inner: { c: [need({ get self() { return v.inner.c[0]!; }, bad: "x" })] as const } };
declare function first<T>(x: readonly [T]): T;
caller({ c: first(v.inner.c) }).c(1);`,
    [text("4,78")],
  ],
  "a member of a static property": [
    `${need}${caller}export class Svc { static routes = { c: need({ get self() { return Svc.routes.c; }, bad: "x" }) }; }\ncaller(Svc.routes).c(1);`,
    [text("4,85")],
  ],
  "a `new` expression in a member": [
    `declare class Box<T extends Record<string, number | object>> { constructor(x: T); readonly value: T; }
export const v = { c: new Box({ get self() { return v.c; }, bad: "x" }) };
type V = typeof v.c;
export function f(c: V) { c.nope; }`,
    [text("2,61"), nope("4,29", "Box<{ readonly self: Box<...>; bad: string; }>")],
  ],
  "a tagged template in a member": [
    `declare function tag<T extends Record<string, number | object>>(strings: TemplateStringsArray, x: T): T;
export const v = { c: tag\`\${{ get self() { return v.c; }, bad: "x" }}\` };
type V = typeof v.c;
export function f(c: V) { c.nope; }`,
    [text("2,59"), nope("4,29")],
  ],
  // `checkExpressionCached` stores the type of a default while the type that its pattern implies is being computed.
  "a default in the pattern of a parameter": [
    `${need}export function f({ a = need({ get self() { return f().a; }, bad: "x" }) } = {}) { return { a }; }`,
    [text("2,62")],
  ],
  "a default in a nested pattern": [
    `${need}export function f({ o: { a = need({ get self() { return f().a; }, bad: "x" }) } = {} } = {}) { return { a }; }`,
    [text("2,67")],
  ],
  "a default in an array pattern": [
    `${need}export function f([a = need({ get self() { return f()[0]; }, bad: "x" })] = []) { return [a] as const; }`,
    [text("2,62")],
  ],
  "a default in the pattern of a variable": [
    `${need}export function f() { const { a = need({ get self() { return f(); }, bad: "x" }) } = {}; return a; }`,
    [text("2,70")],
  ],
  // The type of the property comes from `this.a = a`. The walk checks `a` again, and gets the type that the resolution inside stored.
  "a property that the constructor assigns a name of a pattern to": [
    `${need}export class C { a; constructor({ a = need({ get self() { return new C().a; }, bad: "x" }) } = {}) { this.a = a; } }`,
    [text("2,80")],
  ],
  // The default is checked twice: for the type that the pattern implies, which stores nothing, and for the type of `a`.
  "a default in a pattern that reads a member of the call": [
    `${need}export function f({ a = need({ get self() { return f().a; }, bad: "x" }).bad } = {}) { return { a }; }`,
    [text("2,36"), text("2,62")],
  ],
  // A function with type parameters gets the types of its parameters where it is checked, not from the call around it.
  "the default of a parameter of a generic function expression": [
    `declare function need<T extends () => number>(x: T): T;\nexport const g = function <U>(a = need(() => a)) { return a; };`,
    [cyclic("2,46")],
  ],
  // The default is compared with the type of the property, which has its own request.
  "a parameter property that is read earlier": [
    `${need}export function early(c: C) { return c.p; }\nexport class C { constructor(readonly p = need({ get self() { return p; }, bad: "x" })) {} }`,
    [text("3,76")],
  ],
  // The initializer of `v` is checked once, inside the resolution of the call, and the assignment with it.
  "an assignment in an initializer": [
    `${need}export const f = () => {\n  let x: { bad: string } | undefined;\n  const v = (x = need({ get self() { return v; }, bad: "x" }));\n  return x;\n};`,
    [text("4,51")],
  ],
  // The initializer of `v` is checked twice: inside the resolution of the call, where `bad` is a `string`, and around it,
  // where the call has failed and `bad` is a `number | object`. Both checks report, and nothing is retracted.
  "an assignment to a property of the call, checked twice": [
    `${need}export const v = (need({ get self() { return v; }, bad: "x" }).bad = true);`,
    [
      "(2,19): error TS2322: Type 'boolean' is not assignable to type 'number | object'.",
      "(2,19): error TS2322: Type 'boolean' is not assignable to type 'string'.",
      "(2,30): error TS2322: Type 'boolean' is not assignable to type 'number | object'.",
      text("2,52"),
    ],
  ],
  // `getQuickTypeOfExpression` checks the callee alone. The check of the initializer inside the resolution is the only
  // one, and the type that it prints is the one of the resolution inside.
  "the result of the call is called, checked once": [
    `${need}export const v = need({ get self() { return v; }, bad: "x" })();`,
    [
      "(2,14): error TS7022: 'v' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "(2,18): error TS2349: This expression is not callable.",
      "(2,29): error TS7023: 'self' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      text("2,51"),
    ],
  ],
  // `getTypeOfExpression` of `z === need(..)` goes on with the new signature, and reports no comparison. The check
  // inside the resolution found one between types that overlap.
  "a comparison with the call that a walk reads": [
    `${need}declare const z: { bad: string };
export const f = () => {
  let x: boolean | undefined;
  const v = (x = z === (need({ get self() { return v; }, bad: "x" })));
  x;
  return x;
};`,
    ["(5,36): error TS2322: Type 'boolean' is not assignable to type 'number | object'.", text("5,58")],
  ],
  // The next `getTypeOfExpression` of the assigned value reads no stored type: `x` isn't narrowed by what the call
  // returned at first.
  "an optional chain on the call that a later walk reads": [
    `interface Rec<T> { r: Rec<T>; t: T }
declare function need<T extends Record<string, number | object>>(x: T): Rec<T>;
export const f = () => {
  let x: { bad: string } | undefined;
  const v = (x = need({ get self() { return v; }, bad: "x" })?.r.t);
  x.bad;
  return x;
};
export const n: never = f();`,
    [
      text("5,51"),
      "(6,3): error TS18048: 'x' is possibly 'undefined'.",
      "(9,14): error TS2322: Type '{ bad: string; } | undefined' is not assignable to type 'never'.",
    ],
  ],
  // No call fails here. The first request for the type of `a` gets `{ v: any }`, and the property has the `any` that the
  // request inside it assigned. Each `return` is a `checkExpressionCached` of its own: the second one reads `any`.
  "a property with a circular initializer that two return statements read": [
    `declare function box<T>(f: () => T): { v: T };
declare const cond: boolean;
declare const w: { x: number } | { bad: string };
export const early = new C().m();
export class C {
  a = box(() => this.a);
  m() {
    let x; x = cond ? this.a : w; if ("bad" in x) { return x.bad; } return x;
  }
}
export const n: never = new C().m();`,
    [
      "(4,26): error TS2449: Class 'C' used before its declaration.",
      "(6,3): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "(6,11): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "(11,14): error TS2322: Type 'any' is not assignable to type 'never'.",
    ],
  ],
  // One `checkExpressionCached` reads the property twice, and finds the first type in `flowTypeCache` the second time.
  "a property with a circular initializer that one return statement reads twice": [
    `declare function box<T>(f: () => T): { v: T };
export const early = C.m();
export class C {
  static a = box(() => C.a);
  static m() {
    let x; x = C.a; let y; y = x; return { x, y };
  }
}
export const n: never = C.m();`,
    [
      "(2,22): error TS2449: Class 'C' used before its declaration.",
      "(4,10): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "(4,18): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "(9,14): error TS2322: Type '{ x: { v: any; }; y: { v: any; }; }' is not assignable to type 'never'.",
    ],
  ],
  // The message of the failed call prints the type of `f`, and the return type of `f` is the one from that moment.
  "the narrowed name in a returned object literal": [
    `type Filter<T, U> = T extends U ? T : never;
declare function has<T extends { g: unknown }>(x: T): x is Filter<T, { id: unknown }>;
declare function ok(value: unknown): asserts value;
declare const request: { g: typeof f; id: number } | { method: string } | undefined;
export const f = () => {
  ok(has(request) || request === undefined);
  return { request };
};
const q = f().request;
if (q) q.id;`,
    [
      "(6,10): error TS2345: Argument of type '{ g: () => { request: ... | undefined; }; id: number; } | { method: string; } | undefined' is not assignable to parameter of type '{ g: unknown; }'.",
    ],
  ],
  // No call fails here. The default `a` is `any` while the type that the pattern implies is computed, and `() => "x" | "y"` after it.
  "a pattern whose default reads an earlier name": [
    `declare const n: () => "x" | "y";\nexport const [a, b = a] = [n, () => "x"];\nexport const t: "x" | "y" = b();`,
    [`(3,14): error TS2322: Type 'string' is not assignable to type '"x" | "y"'.`],
  ],
};

const check = async (cwd: string, ...flags: string[]) => {
  const { stdout, exitCode } = await run([bunExe(), "check", "--no-pretty", ...flags, "-p", "."], cwd, {
    ...bunEnv,
    NO_COLOR: "1",
  });
  return { errors: stdout.split("\n").filter(line => line.includes("error TS")), exitCode };
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const [source, errors] = programs[name];
  using dir = tempDir("check-calls-that-fail", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["main.ts"] }),
    "main.ts": `${source}\n`,
  });
  expect(await check(String(dir))).toEqual({ errors: errors.map(it => `main.ts${it}`), exitCode: 1 });
});

// b.ts reads the return type of `f`. On several threads its task infers it, and resolves the calls in a.ts, which it does not visit.
test.concurrent.each([1, 2, 4, 16])("another file reads the return type, on %d threads", async threads => {
  using dir = tempDir("check-calls-that-fail", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["b.ts", "a.ts"] }),
    "a.ts": `${asserted}export const f = () => {\n  ok(has(request));\n  return request.id;\n};\n`,
    "b.ts": `import { f } from "./a";\nexport const r: string = f();\n`,
  });
  expect(await check(String(dir), "--threads", String(threads))).toEqual({
    errors: [`a.ts${refused("6,10")}`, `a.ts${missing("7,18")}`],
    exitCode: 1,
  });
});

// a.ts imports b.ts back, so b.ts is checked first. Its task checks the initializer of `v` inside the resolution of the
// call, and the task of a.ts finds those types. The walk from `x.bad` computes the assigned type again.
test.concurrent.each([1, 2, 4, 16])("an earlier file reads the return type, on %d threads", async threads => {
  using dir = tempDir("check-calls-that-fail", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts", "b.ts"] }),
    "a.ts": `import { other } from "./b";
${need}export const f = () => {
  let x: { bad: string } | undefined;
  const v = (x = need({ get self() { return v; }, bad: "x" }));
  x.bad;
  return x;
};
export const used = other;
`,
    "b.ts": `import { f } from "./a";\nexport const r: string = f();\nexport const other = 1;\n`,
  });
  expect(await check(String(dir), "--threads", String(threads))).toEqual({
    errors: [
      `a.ts${text("5,51")}`,
      "a.ts(6,3): error TS18048: 'x' is possibly 'undefined'.",
      "b.ts(2,14): error TS2322: Type '{ bad: string; } | undefined' is not assignable to type 'string'.",
    ],
    exitCode: 1,
  });
});

// tsc exits with 0 for these. Without the errors of the failed call, the comment above the next line had nothing to expect.
test.concurrent.each([
  `${asserted}export const f = () => {\n  // @ts-expect-error\n  ok(has(request));\n  // @ts-expect-error\n  return request.id;\n};`,
  guarded("declare function use(x: unknown): void;", "// @ts-expect-error\n  use(has(r) || (r = { a: 1 }));"),
])("the errors of the call are all that is wrong, program %#", async source => {
  using dir = tempDir("check-calls-that-fail", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["main.ts"] }),
    "main.ts": `${source}\n`,
  });
  expect(await check(String(dir))).toEqual({ errors: [], exitCode: 0 });
});

// Each function is resolved inside the other. The file that is checked first decides which call fails around which, so
// tsc prints the last line only when m3.ts is first. A task that is not first in that order starts over.
const ring = {
  "lib.ts": `export declare function need<T extends Record<string, number | object>>(x: T): T;
export declare class Builder<I> {
  input<P extends Record<string, number | object>>(p: P): Builder<P>;
  query(f: (i: I) => void): { in: I };
}
export declare const pub: Builder<void>;
`,
  "m0.ts": `import { pub } from "./lib";
import { r3 } from "./m3";
export function r0() { return pub.input({ get peer() { return r3(); }, bad: "x" }).query(i => {}); }
`,
  "m3.ts": `import { need } from "./lib";
import { r0 } from "./m0";
export function r3() { return need({ bad: "x", get peer() { return r0(); } }); }
`,
};
const inRing = [
  `m0.ts${text("3,72")}`,
  `m3.ts${text("3,38")}`,
  "m0.ts(3,90): error TS2345: Argument of type '(i: { readonly peer: Record<string, number | object>; bad: string; }) => void' is not assignable to parameter of type '(i: Record<string, number | object>) => void'.",
];
describe.each([
  [["m0.ts", "m3.ts"], inRing.slice(0, 2)],
  [["m3.ts", "m0.ts"], inRing],
])("a ring of two files, %j first", (files, errors) => {
  test.concurrent.each([1, 2, 4, 16])("on %d threads", async threads => {
    using dir = tempDir("check-calls-that-fail", {
      "tsconfig.json": JSON.stringify({ compilerOptions, files }),
      ...ring,
    });
    const found = await check(String(dir), "--threads", String(threads));
    expect({ ...found, errors: found.errors.sort() }).toEqual({ errors: errors.toSorted(), exitCode: 1 });
  });
});
