// What is reported while a loop is analyzed stays reported, also under a name that turns out to be made from itself: nothing is checked again with the same types.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { run } from "../../aot/harness/run";
import { tsc } from "./differential";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The exit code too: a check that crashed reports no error.
const check = async (program: string) => {
  using dir = tempDir("check-reports-of-loops-around-cycles", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  return { errors: [...told].map(([, at, code]) => `${at} ${code}`), exitCode };
};
const errorsOf = async (program: string) => (await check(program)).errors;

const program = `interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const n: number; declare const c: boolean; declare const l: L; declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
export function spread(b: any) { let a = []; let d = []; for (let i = 0; i < n; i++) { a = [...a, d]; d = d.slice(1); var t = [...a, b]; a = over(t as any); } }
export function tested() { let a; let b: L | undefined = l; let d = []; for (let i = 0; i < n; i++) { if (d) { b = b!.pick(d as never as unknown); } let t = d.concat(1 as any); d = over(t as any); a = b.toString(); d = [...d, a]; } }
export function copied() { let a = []; let b; for (let i = 0; i < n; i++) { b = b; a = a.filter(Boolean); let t = b; if (c) b = t; b = l.pick(b); if (a === null) continue; const u = a.toString(); b = u; } }
`;

// The errors are those of TypeScript 7.0.2.
test("what a loop reports around names that are made from themselves", async () => {
  expect(await errorsOf(program)).toEqual([
    "(3,50) TS7034",
    "(3,107) TS7005",
    "(3,123) TS7022",
    "(3,138) TS2322",
    "(4,65) TS7034",
    "(4,124) TS7005",
    "(4,154) TS7022",
    "(4,158) TS7005",
    "(4,178) TS2322",
    "(5,32) TS7034",
    "(5,88) TS7005",
    "(5,111) TS7022",
  ]);
});

// A name in each loop is assigned another type by a request in between, so nothing that read it is kept for the next
// visit. The second visit of a check in a loop is the same visit: it has the types of the first.
const assignedMeanwhile = `interface L { v: number }
declare const c: boolean; declare const l: L; declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
declare function cb<T>(f: (x: T) => T, x: T): T; declare function take(q?: never[]): void;
export function once() { let b = 0; let d = null; for (const x of [1, 2]) { for (const k in l) { d; } const t = over(d); d = [t]; d = cb(x => b, d); } return b; }
export function first() { let e: L | undefined = l; var a; do { a = a.concat(a); let t: typeof e = a; a = t; e = [take(a)]; if (typeof e === "number") { e = e.toFixed(); } else { a = e; } } while (c); }
`;

// The errors are those of TypeScript 7.0.2 and 7.1: `b` in `once` has one TS2322, and the argument of `take` has its TS2345.
test("what a loop reports below a name that was assigned another type meanwhile", async () => {
  expect(await errorsOf(assignedMeanwhile)).toEqual([
    "(4,109) TS7022",
    "(4,143) TS2322",
    "(5,69) TS18048",
    "(5,71) TS2339",
    "(5,110) TS2741",
    "(5,120) TS2345",
    "(5,120) TS2740",
    "(5,160) TS2339",
  ]);
});

// A loop resolves a call again from each type that a name has on the way, and stores none of those signatures. TypeScript
// checks an argument under a check mode, so the return type of the first look at a callback there is stored as it is, also
// where it comes from a type that the loop has not completed. The errors of each row are those of TypeScript 7.1.
const inLoopsThatAssignTheirArgument: Record<string, [program: string, errors: string[]]> = {
  // `out` is `number[] | null` only after the loop has assigned it. The literal that `x => "place"` returns stays a literal.
  literalOfCallback: [
    `declare function placeOne(xs: number[], step: (x: number) => "place" | "skip"): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "place"); } return out; }
`,
    [],
  ],
  literalOfFunctionExpression: [
    `declare function placeOne(xs: number[], step: (x: number) => "place" | "skip"): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, function (x) { return "place"; }); } return out; }
`,
    [],
  ],
  // The same loop with a literal that the return type does not have: TS2820 names the literal, not `string`.
  wrongLiteralOfCallback: [
    `declare function placeOne(xs: number[], step: (x: number) => "place" | "skip"): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "plase"); } return out; }
`,
    ["(2,154) TS2820"],
  ],
  // The forms of #49219 that have a callback: a member of a literal, a callback that returns a literal, and one without
  // parameters.
  literalsOfCallbacksAndMembers: [
    `type Place = { kind: 'place'; id: string; on?: (x: number) => 'a' | 'b' };
declare function placeOne(xs: number[], step: Place): number[] | null;
declare function placeBy(xs: number[], step: (x: number) => Place): number[] | null;
declare function placeIf(xs: number[], keep: () => 'place' | 'skip'): number[] | null;
declare const c: boolean;
export function w1(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, { kind: 'place', id, on: x => 'a' }); } return out; }
export function w2(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeBy(out, x => ({ kind: 'place', id })); } return out; }
export function w3(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; while (c) { out = out && placeIf(out, () => 'place'); } return out; }
export function w4(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out ? placeIf(out, () => 'place') : null; } return out; }
`,
    [],
  ],
  // The callback has no check mode here, and what it returns reads `c`, which the loop tests. The type of the first look
  // still stays: a later look would widen the literals.
  literalBehindCondition: [
    `declare const c: boolean;
declare function placeOne(xs: number[], step: (x: number) => "place" | "skip"): number[] | null;
export function f(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { out = out && placeOne(out, x => (c && "place") || "skip"); } return out; }
`,
    [],
  ],
  tupleOfCallback: [
    `declare const c: boolean;
declare function placeOne(xs: number[], step: (x: number) => [number, string]): number[] | null;
export function f(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { out = out && placeOne(out, x => (c ? [1, "a"] : [2, "b"])); } return out; }
`,
    [],
  ],
  literalOfAsyncCallback: [
    `declare const c: boolean;
declare function placeOne(xs: number[], step: (x: number) => Promise<"place" | "skip">): number[] | null;
export function f(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { out = out && placeOne(out, async x => "place"); } return out; }
`,
    [],
  ],
  literalOfGeneratorCallback: [
    `declare const c: boolean;
declare function placeOne(xs: number[], step: () => Generator<number, "place" | "skip", boolean>): number[] | null;
export function f(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { out = out && placeOne(out, function* () { const keep = yield 1; return keep ? "place" : "skip"; }); } return out; }
`,
    [],
  ],
  // The first look reports TS1058 for the `then` of what the callback returns. The next look reports it again, once.
  reportOfFirstLook: [
    `declare const c: boolean;
declare const thenable: { then(x: number): void };
declare function placeOne(xs: number[], step: (x: number) => Promise<unknown>): number[] | null;
export function f(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { out = out && placeOne(out, async x => thenable); } return out; }
`,
    ["(4,122) TS1058"],
  ],
  // The same callback as an argument of `new`, in a template with a tag, and in an optional call.
  literalOfCallbackOfNew: [
    `declare class Placer { constructor(xs: number[], step: (x: number) => "place" | "skip"); out: number[] | null }
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && new Placer(out, x => "place").out; } return out; }
`,
    [],
  ],
  literalOfCallbackInTemplate: [
    `declare function tag(s: TemplateStringsArray, xs: number[], step: (x: number) => "place" | "skip"): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && tag\`\${out}\${x => "place"}\`; } return out; }
`,
    [],
  ],
  literalOfCallbackOfOptionalCall: [
    `declare const o: { placeOne(xs: number[], step: (x: number) => "place" | "skip"): number[] | null } | undefined;
export function f(xs: number[], ids: string[]): number[] | null | undefined { let out: number[] | null | undefined = xs; for (const id of ids) { out = out && o?.placeOne(out, x => "place"); } return out; }
`,
    [],
  ],
  // While `((p) => p)(d)` is resolved, the check of the loop comes to it again. Its signature is `anySignature` there, and
  // nothing of the call is checked. `t` has its type: TS2322 is for `boolean`, and for `string | number`.
  functionCalledAtOnce: [
    `declare function gen<T>(x: T): T;
declare function over(x: string): number;
declare function over(x: number): string;
declare function over(x: unknown): boolean;
export function f() { let d = null; for (const x of [1, 2]) { const t = over(d); d = ((p) => p)(t); d = gen(((p) => p)(d)); const u: string = t; } return d; }
`,
    ["(5,131) TS2322"],
  ],
  functionCalledAtOnceAfterCycle: [
    `declare function gen<T>(x: T): T;
export function f() { let d: string | number = 1; for (const x of [1, 2]) { const t = gen(d); d = t; d = gen(((p) => p)(d)); const u: boolean = t; } return d; }
`,
    ["(2,132) TS2322"],
  ],
  // The same outside the check of the loop: the walk comes to the call from `c || ...`.
  functionCalledAtOnceBehindOperator: [
    `declare const c: boolean;
export function f() { let d = null; while (c) { d = (c || ((p = null) => p)(d)) && 1; } return d; }
`,
    [],
  ],
  // The callback's first look is behind a function that is called at once, and a name made from itself is read in it.
  callbackBehindFunctionCalledAtOnce: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function placeOne(xs: number[], step: (x: number) => "place" | "skip"): number[] | null;
export function f(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { const t = gen(out); out = gen(((p) => p)(out && placeOne(out, x => (gen(t), "place")))); } return out; }
export function g(xs: number[]): number[] | null { let out: number[] | null = xs; while (c) { const t = gen(out); out = gen(((p) => p)(out && placeOne(out, x => (((q) => q)(t), "place")))); } return out; }
`,
    [],
  ],
  // `current` is `number[]` while the loop is analyzed, and that is what the first look returns.
  nameNarrowedByTheLoop: [
    `declare function run(xs: number[], step: () => number[]): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { const current: number[] | null = out; out = out && run(out, () => current); } return out; }
`,
    [],
  ],
  // TypeScript checks what is under `!` and what a spread takes without a check mode, apart from the loop: `current` is
  // `number[] | null` there. Both pass on main too.
  callbackBehindNonNull: [
    `declare function run(xs: number[], step: () => number[]): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { const current: number[] | null = out; out = out && run(out, (() => current)!); } return out; }
`,
    ["(2,182) TS2345"],
  ],
  callbackInSpreadMember: [
    `declare function run(xs: number[], step: { v: () => number[] }): number[] | null;
export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { const current: number[] | null = out; out = out && run(out, { ...{ v: () => current } }); } return out; }
`,
    ["(2,182) TS2345"],
  ],
  // The rows from here pass on main too. Each fails if the first look of an argument is stored with one condition less.
  // A first look that reports is not stored: TS1058 stays, and TypeScript reports an awaited union once.
  reportOfFirstLookOnly: [
    `declare const c: boolean;
declare const thenable: { then(x: number): void };
declare function gen<T>(x: T): T;
declare function placeOne(xs: number[], step: (x: number) => Promise<unknown>): number[] | null;
export function f(xs: number[]) { let out: number[] | null = xs; while (c) { out = out && placeOne(out, async x => g(out)); } return out; }
export function g(xs: number[] | null) { let d = xs; do { d = gen(d && placeOne(d, async x => thenable)); } while (c); return d; }
`,
    ["(6,84) TS1058"],
  ],
  awaitedUnionReportedOnce: [
    `declare const c: boolean;
declare const bad: { then(a: number): void };
declare function both<T, V>(a: T, b: V): T | V;
declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
declare function done(): void;
declare function pV(xs: unknown, step: (x: number) => void): number[] | null;
declare class Pl { constructor(xs: unknown, step: (x: number) => Promise<unknown>, z?: unknown); out: number[] | null }
export function f0(xs: number[] = []) { let out: number[] | null = xs; for (const i of [1, 2]) { const t = both(out, 1); out = out && new Pl(out, async x => (c ? bad : done()), over(t as any)).out; } }
export const f2 = function (xs: number[] = []) { let d: string | number | number[] | null = 1; for (;;) { d = (d ? pV(d, async x => (c ? bad : done())) : null); if (c) break; } };
`,
    ["(8,104) TS7022", "(8,147) TS1058"],
  ],
  awaitedUnionBehindDirectives: [
    `declare const c: boolean;
declare const bad: { then(a: number): void };
declare function both<T, V>(a: T, b: V): T | V;
declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
declare function done(): void;
declare function pV(xs: unknown, step: (x: number) => void): number[] | null;
declare class Pl { constructor(xs: unknown, step: (x: number) => Promise<unknown>, z?: unknown); out: number[] | null }
export function f0(xs: number[] = []) { let out: number[] | null = xs; for (const i of [1, 2]) {
  // @ts-expect-error
  const t = both(out, 1);
  // @ts-expect-error
  out = out && new Pl(out, async x => (c ? bad : done()), over(t as any)).out; } }
export const f2 = function (xs: number[] = []) { let d: string | number | number[] | null = 1; for (;;) { d = (d ? pV(d, async x => (c ? bad : done())) : null); if (c) break; } };
`,
    [],
  ],
  // `F` is inferred from the callback itself. Its return type is not stored apart from its check, so `kind` is `"place"`.
  callbackThatInfersItsOwnType: [
    `interface Step { kind: "place" | "skip" }
type Cb = (x: number) => Step;
declare function reg<F>(xs: unknown, step: F | Cb): F | null;
declare function gen<T>(x: T): T;
export function f() {
  let d = null;
  for (const x of [1, 2]) {
    // @ts-expect-error
    const t = gen(d);
    d = reg(t, v => ({ kind: "place" }));
  }
  return d;
}
export const k: "place" | undefined = f()?.(1).kind;
`,
    [],
  ],
  // `x` is a parameter of the callback around `() => [x]`. The first look at the inner one is not stored while the outer one
  // is checked: TS2322 is reported for `x` only, not for `[x]` as well.
  callbackInsideCallback: [
    `declare function gen<T>(x: T): T;
declare function strings(f: () => string[]): number;
declare class Box<V> { constructor(v: V); own<T extends () => any>(x: T): T }
export function f() { let d = null; for (const i of [1, 2]) { const t = gen(d); d = t; d = new Box(d).own((x = 1) => strings(() => [x])); } return d; }
`,
    ["(4,69) TS7022", "(4,133) TS2322"],
  ],
};

test.concurrent.each(Object.entries(inLoopsThatAssignTheirArgument))(
  "what a loop leaves of a call that it resolves more than once: %s",
  async (_, [program, errors]) => {
    expect(await check(program)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  },
);

// Each namespace writes the return type of the callback in another way, or takes it from a type argument or a type
// parameter. The errors are those of TypeScript 7.1: TS2820 for each wrong literal, and TS2322 where `R` is inferred from
// the callback as `boolean`.
const waysToWriteTheReturnType = `namespace templateLiteralReturnType { declare function placeOne(xs: number[], step: (x: number) => \`\${number}px\`): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => \`\${x}px\`); } return out; } }
namespace literalForTemplateLiteralReturnType { declare function placeOne(xs: number[], step: (x: number) => \`id-\${string}\`): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "id-1"); } return out; } }
namespace inlineObjectReturnType { declare function placeOne(xs: number[], step: (x: number) => { kind: "place" | "skip" }): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => ({ kind: "place" })); } return out; } }
namespace inlineObjectOfAliasReturnType { type R = "place" | "skip"; declare function placeOne(xs: number[], step: (x: number) => { kind: R }): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => ({ kind: "place" })); } return out; } }
namespace wrongLiteralInInlineObject { declare function placeOne(xs: number[], step: (x: number) => { kind: "place" | "skip" }): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => ({ kind: "plase" })); } return out; } }
namespace arrayOfInlineObject { declare function placeOne(xs: number[], step: (x: number) => { kind: "place" | "skip" }[]): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => [{ kind: "place" }]); } return out; } }
namespace promiseOfInlineObject { declare function placeOne(xs: number[], step: (x: number) => Promise<{ kind: "place" | "skip" }>): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, async x => ({ kind: "place" })); } return out; } }
namespace unionWithFunctionType { declare function placeOne(xs: number[], step: (x: number) => "place" | "skip" | (() => void)): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "place"); } return out; } }
namespace uppercaseString { declare function placeOne(xs: number[], step: (x: number) => Uppercase<string>): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "PLACE"); } return out; } }
namespace genericCalleeFixedReturnType { declare function placeOne<T>(xs: T[], step: (x: T) => "place" | "skip"): T[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "place"); } return out; } }
namespace genericCalleeWrongLiteral { declare function placeOne<T>(xs: T[], step: (x: T) => "place" | "skip"): T[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "plase"); } return out; } }
namespace genericCalleeInlineObject { declare function placeOne<T>(xs: T[], step: (x: T) => { kind: "place" | "skip" }): T[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => ({ kind: "place" })); } return out; } }
namespace typeArgumentOfAlias { type Step<R> = (x: number) => R; declare function placeOne(xs: number[], step: Step<"place" | "skip">): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "place"); } return out; } }
namespace typeArgumentOfAliasWrongLiteral { type Step<R> = (x: number) => R; declare function placeOne(xs: number[], step: Step<"place" | "skip">): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "plase"); } return out; } }
namespace typeArgumentOfInterface { interface Options<R> { step: (x: number) => R } declare function placeOne(xs: number[], o: Options<"place" | "skip">): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, { step: x => "place" }); } return out; } }
namespace typeArgumentOfClass { declare class Placer<R> { placeOne(xs: number[], step: (x: number) => R): number[] | null } declare const placer: Placer<"place" | "skip">; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placer.placeOne(out, x => "place"); } return out; } }
namespace explicitTypeArgument { declare function placeOne<R>(xs: number[], step: (x: number) => R): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne<"place" | "skip">(out, x => "place"); } return out; } }
namespace explicitTypeArgumentWrongLiteral { declare function placeOne<R>(xs: number[], step: (x: number) => R): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne<"place" | "skip">(out, x => "plase"); } return out; } }
namespace inlineObjectOfTypeParameterExplicit { declare function placeOne<R>(xs: number[], step: (x: number) => { kind: R }): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne<"place" | "skip">(out, x => ({ kind: "place" })); } return out; } }
namespace typeParameterOfEnclosingFunction { export function g<R extends "place" | "skip">(r: R, placeOne: (xs: number[], step: (x: number) => R) => number[] | null, xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => r); } return out; } }
namespace unionOfCallbackTypes { type F = (x: number) => "place" | "skip"; type G = (x: number) => "place" | "skip"; declare function placeOne(xs: number[], step: F | G): number[] | null; export function f(xs: number[], ids: string[]): number[] | null { let out: number[] | null = xs; for (const id of ids) { out = out && placeOne(out, x => "place"); } return out; } }
namespace inferredConstrained { declare function pick<R extends "place" | "skip">(xs: number[], step: (x: number) => R): R | null; export function f(xs: number[], ids: string[]) { let out: number[] | null = xs; let last: "place" | "skip" | null = null; for (const id of ids) { last = out && pick(out, x => "place"); out = last ? out : null; } return last; } }
namespace inferredBooleanForResult { declare function pick<R>(xs: number[], step: (x: number) => R): R | null; export function f(xs: number[], ids: string[]) { let out: number[] | null = xs; let last: string | null = null; for (const id of ids) { last = out && pick(out, x => true); out = last ? out : null; } return last; } }
namespace inferredInlineObjectOfTypeParameter { declare function pick<R>(xs: number[], step: (x: number) => { kind: R }): R | null; export function f(xs: number[], ids: string[]) { let out: number[] | null = xs; let last: string | null = null; for (const id of ids) { last = out && pick(out, x => ({ kind: true })); out = last ? out : null; } return last; } }
export {};
`;

test.concurrent("what a loop leaves of a callback, for each way to write its return type", async () => {
  expect(await check(waysToWriteTheReturnType)).toEqual({
    errors: [
      "(5,303) TS2820",
      "(11,277) TS2820",
      "(14,319) TS2820",
      "(18,302) TS2820",
      "(23,248) TS2322",
      "(24,269) TS2322",
    ],
    exitCode: 1,
  });
});

// `map` is declared to return `Box<U>`, and the first look at `() => true` returns the literal `true` for `U`. The call
// widens it: TypeScript 7.1 prints `Box<boolean>`. This passes on main too, and fails if that look is stored apart from the call.
test.concurrent("what a loop leaves of a callback that returns a literal for a type parameter", async () => {
  using dir = tempDir("check-reports-of-loops-around-cycles", {
    "tsconfig.json": tsconfig,
    "main.ts": `interface A { k: 1 } interface B { k: 2 } interface C { k: 3 }
declare const first: A;
declare const anyf: any;
declare function gen<T>(x: T): T;
declare class Box<T> { constructor(v: T); v: T; map<U>(f: (v: T) => U): Box<U> }
export function f0() { let d; let b: A | B | C = first; for (const x of [1, 2]) { d = gen(d); const t0 = gen(gen(d)); d = b.toString(); b = anyf(d); [b] = [new Box(t0).map(() => true)]; } return [d, b] as const; }
`,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.startsWith("main.ts("));
  expect({ told, exitCode }).toEqual({
    told: [
      "main.ts(6,101): error TS7022: 't0' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "main.ts(6,151): error TS2322: Type 'Box<boolean>' is not assignable to type 'A | B | C'.",
    ],
    exitCode: 1,
  });
});

// The products below are checked by `bun check` and by TypeScript 7.1, which have to agree: a function on each line, so
// a line is a combination. A debug build is 10 to 100 times slower, so it writes and checks a sample, always the same one.
const every = isDebug || isASAN ? 25 : 1;
const sampled = <T>(all: Iterable<T>) => [...all].filter((_, index) => index % every === 0);

function* product<T extends unknown[][]>(...lists: T): Generator<{ [K in keyof T]: T[K][number] }> {
  if (lists.length === 0) return yield [] as never;
  const [first, ...rest] = lists;
  for (const item of first) for (const others of product(...rest)) yield [item, ...others] as never;
}

/** Returns the lines on which the two print other errors. Every function ends with an error that prints a type. */
async function linesThatDifferFromTypeScript(declarations: string[], functions: string[]) {
  const source = [...declarations, ...functions.map((body, index) => `export async function f${index}${body}`)];
  using dir = tempDir("check-loops-against-typescript", {
    "tsconfig.json": tsconfig,
    "a.ts": source.join("\n") + "\n",
  });
  const errorsOf = async (cmd: string[]) => {
    const { stdout } = await run(cmd, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const byLine = new Map<number, string[]>();
    for (const text of stdout.split("\n")) {
      const line = /^a\.ts\((\d+),\d+\): error TS\d+: /.exec(text)?.[1];
      if (line) byLine.set(+line, [...(byLine.get(+line) ?? []), text].sort());
    }
    return byLine;
  };
  const [theirs, ours] = await Promise.all([
    errorsOf([tsc!, "-p", ".", "--pretty", "false"]),
    errorsOf([bunExe(), "check", "--no-pretty"]),
  ]);
  expect(theirs.size).toBe(functions.length);
  return [...new Set([...theirs.keys(), ...ours.keys()])]
    .filter(line => JSON.stringify(theirs.get(line)) !== JSON.stringify(ours.get(line)))
    .map(line => source[line - 1]);
}

// `current` is `number[]` only while the loop is analyzed, and a literal is a literal only in the first look at the
// callback. `const z: never = out` prints the type of what the loop leaves.
test.skipIf(!tsc)("matches tsc on a callback in a loop that assigns the first argument of its call", async () => {
  const declarations = [
    `type R = "place" | "skip"; type Fn = () => number[]; type L = () => R; declare const c: boolean; declare function idf<T>(v: T): T; declare const alt: Fn | undefined; declare const altL: L | undefined;`,
    "declare function run(xs: number[], step: Fn): number[] | null; declare function runN(xs: number[], step: () => number[] | null): number[] | null; declare function runO(xs: number[], o: { v: Fn }): number[] | null; declare function runA(xs: number[], steps: Fn[]): number[] | null; declare class Runner { constructor(xs: number[], step: Fn); out: number[] | null }",
    "declare function runL(xs: number[], step: L): number[] | null; declare function runLO(xs: number[], o: { v: L }): number[] | null; declare class RunnerL { constructor(xs: number[], step: L); out: number[] | null }",
  ];
  // The calls, the type `T` of the callback, a name `ALT` of that type or `undefined`, and what the callback returns.
  const kinds: [callees: string[], type: string, alt: string, returned: string[]][] = [
    [
      ["run(out, CB)", "runN(out, CB)", "runO(out, { v: CB })", "runA(out, [CB])", "new Runner(out, CB).out"],
      "Fn",
      "alt",
      ["current", "out", "xs", "current!", "current ?? xs"],
    ],
    [
      ["runL(out, CB)", "runLO(out, { v: CB })", "new RunnerL(out, CB).out"],
      "L",
      "altL",
      [`"place"`, `(c && "place") || "skip"`, `c ? "place" : "skip"`, `"plase"`],
    ],
  ];
  // What is around the callback `F`.
  const wrappers = [
    "F",
    "(F)",
    "(F)!",
    "c ? F : F",
    "(0, F)",
    "ALT ?? (F)",
    "(c && (F)) || (F)",
    "[F][0]",
    "(() => F)()",
    "idf(F)",
    "(F) satisfies T",
    "(F) as T",
    "<T>(F)",
    "await (F)",
    "{ v: F }.v",
  ];
  const callbacks = ["() => E", "() => { return E; }", "function () { return E; }", "() => (E)"];
  const loops = ["for (const id of ids) { B }", "while (c) { B }", "do { B } while (c);", "{ B }"];
  const assignments = ["out = out && CALL;", "out = out ? CALL : null;", "if (out) out = CALL;"];
  const functions: string[] = [];
  for (const [callees, type, alt, returned] of kinds) {
    // TypeScript checks what is under `!`, under `await` and in a function that is called at once without a check mode,
    // and it keeps that look too: the literal stays a literal. Here it is still `string`, as before. And `satisfies`
    // around a callback that returns the copy still has one TS7024 more than TypeScript.
    const asBefore = type === "L" ? ["(F)!", "(() => F)()", "await (F)"] : ["(F) satisfies T"];
    const around = wrappers.filter(wrapper => !asBefore.includes(wrapper));
    const all = sampled(product(callees, around, callbacks, returned, loops, assignments));
    for (const [callee, wrapper, callback, value, loop, assignment] of all) {
      const written = callback.replace("E", () => value);
      const argument = wrapper
        .replace(/\bF\b/g, () => written)
        .replace(/\bT\b/g, type)
        .replace(/\bALT\b/g, alt);
      const call = callee.replace(/\bCB\b/g, () => argument);
      const body = `const current: number[] | null = out; ${assignment.replace("CALL", () => call)}`;
      functions.push(
        `(xs: number[], ids: string[]) { let out: number[] | null = xs; ${loop.replace("B", () => body)} const z: never = out; }`,
      );
    }
  }
  expect(await linesThatDifferFromTypeScript(declarations, functions)).toEqual([]);
});

// While the arguments of a function that is called where it is written are checked, the call has `anySignature`. A loop
// that comes to the call again in that time checks nothing of it. `const z: never = d` prints what the loop leaves.
test.skipIf(!tsc)("matches tsc on a function that is called where it is written, in a loop", async () => {
  const declarations = [
    "declare const n: number; declare const c: boolean; declare function gen<T>(x: T): T; declare function over(x: number): string; declare function over(x: string): number; declare function over(x: unknown): boolean; declare function one(x: unknown): boolean;",
    "declare function cb<T>(f: (x: T) => T, x: T): T; declare function cbt<T>(f: (this: T, x: T) => T, x: T): T; declare function cbk<T>(x: T, f: (x: T) => T): T;",
  ];
  const firsts = ["const t = over(d);", "const t = one(d);", "const t = gen(d);", "d;"];
  const seconds = [
    "d = ((p) => p)(t);",
    "d = t;",
    "d = [t];",
    "d = ((p) => [p])(t);",
    "d = (function (p) { return p; })(t);",
  ];
  const callbacks = ["y => y", "([y]) => gen(d)", "y => d", "y => [1]", "function (y) { return this; }", "y => gen(y)"];
  const calls = ["cb(F, d)", "cbt(F, d)", "cbk(d, F)"];
  const wraps = [
    "d = ((p) => p)(X);",
    "d = gen(((p) => p)(X));",
    "d = ((p) => gen(p))(X);",
    "d = ((p, q) => p)(X, d);",
    "d = gen((() => X)());",
    "d = ((p) => p)(gen(X));",
    "d = (c || ((p = null) => p)(X)) && 1;",
  ];
  const loops = ["for (let i = 0; i < n; i++) { B }", "while (c) { B }"];
  const functions = sampled(product(firsts, seconds, callbacks, calls, wraps, loops))
    // `d;` declares no `t`.
    .filter(([first, second]) => first.startsWith("const t") || !/\bt\b/.test(second))
    .map(([first, second, callback, call, wrap, loop]) => {
      const body = `${first} ${second} ${wrap.replace("X", () => call.replace("F", () => callback))}`;
      return `() { let d = null; ${loop.replace("B", () => body)} const z: never = d; }`;
    });
  expect(await linesThatDifferFromTypeScript(declarations, functions)).toEqual([]);
});

// `F` is inferred from the callback, in a loop around a name that is made from itself, and `user.ts` reads its return
// type. TypeScript 7.1 reports only `shown`, with the literal in the type, and so does every thread count.
test("what another file reads of a callback in a loop is the same on every thread count", async () => {
  using dir = tempDir("check-reports-of-loops-around-cycles", {
    "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), files: ["lib.ts", "user.ts"] }),
    "lib.ts": `interface Step { kind: "place" | "skip" }
type Cb = (x: number) => Step;
declare function reg<F>(xs: unknown, step: F | Cb): F | null;
declare function gen<T>(x: T): T;
export function f() { let d = null; for (const x of [1, 2]) { const t = gen(d); d = t; d = reg(((p) => p)(d), v => ({ kind: "place" })); } return d; }
`,
    "user.ts": `import { f } from "./lib";\nexport const k: "place" | undefined = f()?.(1).kind;\nexport const shown: never = f();\n`,
  });
  for (const threads of [1, 2, 8]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    expect({ errors: stdout.split("\n").filter(line => line.includes("error TS")), exitCode }).toEqual({
      errors: [
        `user.ts(3,14): error TS2322: Type '((v: number) => { kind: "place"; }) | null' is not assignable to type 'never'.`,
      ],
      exitCode: 1,
    });
  }
});
