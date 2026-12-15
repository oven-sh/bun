// What is reported while a loop is analyzed stays reported, also under a name that turns out to be made from itself: nothing is checked again with the same types.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, isASAN, isDebug, tempDir } from "harness";
import { measureCommand } from "../../aot/analysis-scaling/measure-check";
import { run } from "../../aot/harness/run";
import { longLimit } from "../children";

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

const program = `interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const n: number; declare const c: boolean; declare const l: L; declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
export function spread(b: any) { let a = []; let d = []; for (let i = 0; i < n; i++) { a = [...a, d]; d = d.slice(1); var t = [...a, b]; a = over(t as any); } }
export function tested() { let a; let b: L | undefined = l; let d = []; for (let i = 0; i < n; i++) { if (d) { b = b!.pick(d as never as unknown); } let t = d.concat(1 as any); d = over(t as any); a = b.toString(); d = [...d, a]; } }
export function copied() { let a = []; let b; for (let i = 0; i < n; i++) { b = b; a = a.filter(Boolean); let t = b; if (c) b = t; b = l.pick(b); if (a === null) continue; const u = a.toString(); b = u; } }
`;

// The errors are those of TypeScript 7.0.2.
test.concurrent("what a loop reports around names that are made from themselves", async () => {
  const { errors, exitCode } = await check(program);
  expect(errors).toEqual([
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
  expect(exitCode).toBe(1);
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
test.concurrent("what a loop reports below a name that was assigned another type meanwhile", async () => {
  const { errors, exitCode } = await check(assignedMeanwhile);
  expect(errors).toEqual([
    "(4,109) TS7022",
    "(4,143) TS2322",
    "(5,69) TS18048",
    "(5,71) TS2339",
    "(5,110) TS2741",
    "(5,120) TS2345",
    "(5,120) TS2740",
    "(5,160) TS2339",
  ]);
  expect(exitCode).toBe(1);
});

// A loop resolves a call again and again from the types it has collected so far, and stores none of those signatures.
// A callback still keeps what its first contextual check assigned: the types of its parameters and its return type.
// And a call that no candidate accepted is deferred with its callbacks, whichever of those resolutions failed.
const assignedOnce = `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = gen(cb(y => b, d)); } return b; }
`;
const assignedOnceInEachCall = `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = gen(cb(y => b, d)); d = gen(cb(y => b, d)); } return b; }
`;
// More first checks at a time than the checker finds without an index.
const assignedOnceInFortyCalls = `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t];${Buffer.alloc(24 * 40, " d = gen(cb(y => b, d));")} } return b; }
`;
// TypeScript accepts this one: the only error is the one it expects.
const assignedOnceWithoutErrors = `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d;
 // @ts-expect-error TS7022
 const t = gen(d); d = [t];
 d = gen(cb(y => [1], d));
 d = gen(cb(y => [1], d));
 } return b; }
`;
const deferredCall = `interface A { k: 1; next(): B; make: new () => B; later(): Promise<B> }
interface B { k: 2; next(): C; make: new () => C; later(): Promise<C> }
interface C { k: 3; next(): A; make: new () => A; later(): Promise<A> }
interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const n: number;
declare const second: B;
declare const l: L;
declare const anyf: any;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
export function f0() { let a: L | string | number | L[] = l; let b: A | B = second; let d: string | number = 1; for (let i = 0; i < n; i++) { while (i) { d = d.toString(); switch (a.k) { case 1: { b = pred({ v: d }, p => true); } } const t1 = b.next(); d = anyf(t1); } [a] = [b.next()]; } }
`;
const returnedOnce = `declare function fetchPage<T>(cursor: T): T;
declare function pick<T>(f: (prev: T) => "keep" | "drop", init: T): T;
declare function freeze<T>(x: T): T;
export function run(ids: string[]) { let state = null; for (const id of ids) { if (state) continue; const page = fetchPage(state); state = [page]; state = freeze(pick(prev => "keep", state)); } return state; }
`;

// The errors are those of TypeScript 7.1 and 7.0.2: `b` has one TS2322 in each call, `p` has no TS7006, and `"keep"` has no TS2322.
test.concurrent("what a loop reports about the callbacks of a call that it resolves more than once", async () => {
  const programs = {
    assignedOnce,
    assignedOnceInEachCall,
    assignedOnceInFortyCalls,
    assignedOnceWithoutErrors,
    deferredCall,
    returnedOnce,
  };
  const told = await Promise.all(Object.values(programs).map(check));
  expect(Object.fromEntries(Object.keys(programs).map((name, i) => [name, told[i]]))).toEqual({
    assignedOnce: { errors: ["(3,83) TS7022", "(3,120) TS2322"], exitCode: 1 },
    assignedOnceInEachCall: { errors: ["(3,83) TS7022", "(3,120) TS2322", "(3,144) TS2322"], exitCode: 1 },
    assignedOnceInFortyCalls: {
      errors: ["(3,83) TS7022", ...Array.from({ length: 40 }, (_, i) => `(3,${120 + 24 * i}) TS2322`)],
      exitCode: 1,
    },
    assignedOnceWithoutErrors: { errors: [], exitCode: 0 },
    deferredCall: {
      errors: ["(10,183) TS2339", "(10,198) TS2322", "(10,209) TS2353", "(10,239) TS7022", "(10,271) TS2322"],
      exitCode: 1,
    },
    returnedOnce: { errors: ["(4,107) TS7022"], exitCode: 1 },
  });
});

// The first check stays only where the next one could find nothing else. The return type of a first look that reported
// something is computed again, and TS1058 comes from there.
const reportedByFirstLook = `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function both<T, V>(a: T, b: V): T | V;
declare function pred<T>(xs: T[], p: (v: T) => unknown): T[];
declare const bad: { then(a: number): void };
export function f0() { let b = true; let d = null; for (const x of [1, 2]) { if (c) { d; } d = gen(pred([d], async y => bad)); let t = both(d, b); d = { v: t }; } return b; }
`;
// Behind `!` or `satisfies` a callback is checked without a check mode, and its return type is computed apart from the loop.
const behindNonNull = `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function cbz<T>(x: T, f: () => null): T;
export function f() { let d = null; while (c) { let cur: string[] | null = null; cur = d; const t = gen(d); d = [t]; d = cbz(d, (() => cur)!); } }
`;
const behindSatisfies = `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function both<T, V>(a: T, b: V): V;
declare function cbn<T>(f: (x: T) => null, x: T): T;
export function f() { let d = null; while (c) { let cur: string[] | null = null; cur = d; const t = gen(d); d = [t]; d = gen(both(d, cbn((y => cur) satisfies (x: any) => unknown, d))); } }
`;
// A cycle without a loop: `"keep"` has no TS2322.
const withoutLoop = `declare function both<T, V>(a: T, b: V): V;
declare function lit<T>(x: T, f: (v: T) => "keep" | "drop"): T;
export function f() { return both(f(), lit(1, v => "keep")); }
`;
// A method that is in the arguments of no call: `this` keeps the type of its first check, where `v` is not `null`.
const methodOutsideAnyCall = `declare const c: boolean;
declare function gen<T>(x: T): T;
export function f0() { let d = null; while (c) { d; const t = gen(d); d = [t]; const o = { v: t, m: function (this, y: unknown) { return this.v.length; } }; d = gen({ v: o.m(1) }); } return d; }
`;
// `num2` fails on the first pass over the loop and chooses its signature on the next one, which checks `e()`.
const failedThenChosen = `declare function pick<T>(a: unknown, b: T): T;
declare function num2(x: number, y: unknown): number;
declare const anyv: any;
export function f() { let d = null; let e = null; for (const x of [1, 2]) { d; e; e = pick(num2(d, e()), anyv); d = pick(e, anyv); } }
`;

// The errors are those of TypeScript 7.1 and 7.0.2.
test.concurrent("what the first contextual check in a loop leaves to the next one", async () => {
  const programs = {
    reportedByFirstLook,
    behindNonNull,
    behindSatisfies,
    withoutLoop,
    methodOutsideAnyCall,
    failedThenChosen,
  };
  const told = await Promise.all(Object.values(programs).map(check));
  expect(Object.fromEntries(Object.keys(programs).map((name, i) => [name, told[i]]))).toEqual({
    reportedByFirstLook: { errors: ["(6,110) TS1058", "(6,132) TS7022"], exitCode: 1 },
    behindNonNull: { errors: ["(4,97) TS7022", "(4,129) TS2345"], exitCode: 1 },
    behindSatisfies: { errors: ["(5,97) TS7022", "(5,144) TS2322"], exitCode: 1 },
    withoutLoop: { errors: ["(3,17) TS7023"], exitCode: 1 },
    methodOutsideAnyCall: { errors: ["(3,59) TS7022", "(3,86) TS7022"], exitCode: 1 },
    failedThenChosen: { errors: ["(4,97) TS2345", "(4,100) TS2721"], exitCode: 1 },
  });
});

// Each loop leads to a call that is resolved where the loop isn't seen, after the callback in its arguments was checked
// for good from the types of the loop. TypeScript stores that resolution. One that comes later would find the callback
// checked and infer without it: an error goes missing, appears twice, or names another type.
const storedAroundFirstCheck: Record<string, [program: string, errors: string[]]> = {
  keptInPredicate: [
    `declare const c: boolean;
declare function both<T, V>(a: T, b: V): T | V;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
export function f0() { let b = true; let d = []; for (const x of [1, 2]) { if (c) { d; } d = pred([d], y => b); let t = both(d, b); d = { v: t }; } return b; }
`,
    ["(4,104) TS2345", "(4,117) TS7022", "(4,139) TS2353"],
  ],
  methodOfLiteral: [
    `declare const c: boolean;
interface A { k: 1 } interface B { k: 2 }
declare const second: B;
declare function both<T, V>(a: T, b: V): T | V;
declare function cbo<T>(o: { m(x: T): T }, x: T): T;
export function f0() { let d = []; let b: A | B = second; while (c) { b = both(f0(), 1); d = [b, f2()]; } return d; }
export function f2() { let d = null; d = cbo({ m(y) { } }, d); return d; }
`,
    ["(6,17) TS7023", "(6,28) TS7034", "(6,114) TS7005", "(7,48) TS2322"],
  ],
  insideAnotherCallback: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
export function f0() { let b = null; do { b; while (c) { const t2 = pred([b], function () { }); b = cb2(f0(), y => pred([], y => t2)); } } while (c); return b; }
`,
    ["(4,17) TS7023", "(4,64) TS7022", "(4,79) TS2345", "(4,111) TS7024", "(4,125) TS2345"],
  ],
  insideAnotherCallbackWithBlock: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
export function f0() { let b = null; while (c) { b; const t2 = pred([b], function () { }); b = cb2(f0(), y => pred([], y => { return t2 })); } return b; }
`,
    ["(4,17) TS7023", "(4,59) TS7022", "(4,74) TS2345", "(4,106) TS7024", "(4,120) TS2345"],
  ],
  // The return type of `z => t` is asked for while its first check looks at what it returns: the answer is the one that stays.
  returnedWithin: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare function gen<T>(x: T): T;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
export function f0() { let b = null; while (c) { b; const t = gen([b]); b = cb2(f0(), y => pred([], z => t)); } return b; }
`,
    ["(5,17) TS7023", "(5,59) TS7022", "(5,87) TS7024", "(5,101) TS2345"],
  ],
  inAnotherFunction: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function wrap<T>(f: (x: T) => T): T;
export function f0() { let d = []; while (c) { d; const t = gen(d); d = [t]; while (c) { d = g(); } } return d; }
function g() { return wrap(p => [p]); }
`,
    ["(4,57) TS7022", "(4,90) TS2322"],
  ],
  behindNonNullFails: [
    `declare const c: boolean;
declare function both<T, V>(a: T, b: V): T | V;
declare function cbe<T>(f: (x: T) => void, x: T, k: T extends object | null ? 1 : 2): T;
export function f0() { let b = 0; let d = null; for (const x of [1, 2]) { if (c) { d; } d = both(d, cbe((y => null)!, d, 1)); let t = both(d, b); d = { v: t }; } return b; }
`,
    ["(4,122) TS2345", "(4,131) TS7022"],
  ],
  behindNonNullChooses: [
    `declare const c: boolean;
declare function both<T, V>(a: T, b: V): T | V;
declare function cbe<T>(f: (x: T) => void, x: T, k: T extends object | null ? 1 : 2): T;
export function f0() { let b = 0; let d = null; for (const x of [1, 2]) { if (c) { d; } d = both(d, cbe((y => null)!, d, 2)); let t = both(d, b); d = { v: t }; } return b; }
`,
    ["(4,131) TS7022"],
  ],
  inDefaultOfParameter: [
    `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
declare function arr<T>(x: unknown[], f: (a: T) => T): T;
export function f0() { let d = null; for (const x of [1, 2]) { const t = gen(d); d = [t]; d = cb((y, z = arr(d, ({ a }) => a)) => z, d); } return d; }
`,
    ["(4,28) TS7034", "(4,70) TS7022", "(4,110) TS7005", "(4,113) TS2345", "(4,131) TS2322"],
  ],
  inSwitch: [
    `declare function gen<T>(x: T): T;
declare function arr<T>(x: unknown[], f: (a: T) => T): T;
export function f0() { let d = null; for (const x of [1, 2]) { const t = gen(d); d = [t]; switch (arr([], ({ a }) => a)) { case 1: d = gen(d); } } return d; }
`,
    ["(3,70) TS7022", "(3,107) TS2345"],
  ],
  // The default of `y` is checked where the loop is hidden, inside a resolution of `cbk` that another one encloses. The
  // type that it stores there stays: TS2741 is reported once, from the types of the loop.
  defaultCheckedWhereLoopIsHidden: [
    `interface A { k: 1 }
declare const c: boolean;
declare const first: A;
declare function gen<T>(x: T): T;
declare function cbk<T>(x: T, f: (x: T) => T): T;
export function f1() { let d = []; let a: A = first; for (const x of [1, 2]) { d; const t9 = gen(d); d = [t9]; if (c) { d = cbk(a, (y = t9) => y); } } return d; }
`,
    ["(6,89) TS7022", "(6,121) TS2740", "(6,129) TS2345", "(6,133) TS2741", "(6,144) TS2322", "(6,144) TS2322"],
  ],
  // The answer of a request inside the first look stays also where the first look stores its own at once.
  returnedWithinAndStored: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare function gen<T>(x: T): T;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
export function f0() { let b = null; while (c) { b; const t = gen([b]); b = cb2(1, y => pred([], z => t)); } return b; }
`,
    ["(5,59) TS7022", "(5,84) TS7024", "(5,98) TS2345"],
  ],
  // A cycle without a loop: each callback is checked once, inside the call that is resolved first.
  cycleWithoutLoopInsideAnotherCall: [
    `declare function cb<T>(f: (x: T) => T, x: T): T;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare function need<T extends { k: number }>(x: T): T;
declare function take(x: number): number;
export function f0() { return take(cb2(need(cb(v => cb(w => v, f0()), { v: f0() })), v => cb(w => v, 1))); }
`,
    ["(5,17) TS7023", "(5,40) TS2741", "(5,45) TS2741", "(5,48) TS7024", "(5,99) TS2322"],
  ],
  // `m` returns what `gen(t9)` returns, and `t9` is made from `d`. `true` has no TS2322.
  methodThatReturnsNameOfCycle: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function cbo<T>(o: { m(x: T): T }, x: T): T;
export function f0() { let d = []; while (c) { d; const t9 = gen(d); d = [t9]; d = cbo({ m: y => gen(t9) }, true); } return d; }
`,
    ["(4,57) TS7022", "(4,90) TS7023"],
  ],
  // The predicate is checked once inside `y => ..`, and its default is not assignable to `boolean`: one TS2322.
  defaultOfPredicateInsideCallback: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[];
declare function same<V>(a: V, b: V): V;
export function f0() { let b = null; let d = undefined; while (c) { d; b; const t = gen([d, b]); function G(q = [t]) { return 1; } b = cb2(1, y => pred([], (z = same([G], [(q?: number) => 1])) => z)); } return d; }
`,
    ["(6,197) TS2322"],
  ],
};

// Programs that TypeScript accepts, and one that has the error that they don't have. The return type of a first look stays
// where the first check of a callback is final at once.
const acceptedByTypeScript: Record<string, [program: string, errors: string[]]> = {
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
  // The forms of #49219 that have a callback: a member of a literal, a callback that returns a literal, and one without parameters.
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
  // While `((p) => p)(d)` is resolved, the check of the loop comes to it again. Its signature is `anySignature` there, and
  // nothing checks the arguments.
  functionCalledAtOnce: [
    `declare function gen<T>(x: T): T;
declare function over(x: string): number;
declare function over(x: number): string;
declare function over(x: unknown): boolean;
export function f() { let d = null; for (const x of [1, 2]) { const t = over(d); d = ((p) => p)(t); d = gen(((p) => p)(d)); } return d; }
`,
    [],
  ],
  functionCalledAtOnceAfterCycle: [
    `declare function gen<T>(x: T): T;
export function f() { let d = null; for (const x of [1, 2]) { const t = gen(d); d = t; d = gen(((p) => p)(d)); } return d; }
`,
    [],
  ],
};

// A call that no candidate accepted while a loop was seen is deferred. What its other arguments report from the types
// of the loop stays reported, and the check of the statement doesn't report it a second time.
const failedWhileLoopIsSeen: Record<string, [program: string, errors: string[]]> = {
  afterFailedCall: [
    `declare const c: boolean;
declare const anyf: any;
declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
declare function need<T extends { k: number }>(x: T): T;
declare const dd: { v: string };
export function f0() { let d: string | number = 1; let b = true; while (c) { d = gen(d); d = anyf(b); [d] = [need({ v: anyf })]; if (c) { [b] = [cb(y => ({ v: anyf }), d === 1 ? dd : dd).v]; } } return d; }
`,
    ["(7,104) TS2322", "(7,117) TS2353"],
  ],
  // `r` asks for what `f0` returns before the loop is checked, and `num3` fails there. `e` is `undefined` only then.
  askedForBeforeItsLoop: [
    `export const r = f0();
declare const anyv: any;
declare function gen<T>(x: T): T;
declare function pick<T>(a: unknown, b: T): T;
declare function num3(x: unknown, y: number, z: unknown): number;
export function f0() { let d = []; let e; for (const x of [1, 2]) { const t9 = gen(d); d = [t9]; e = pick(num3(e(1), t9, e()), anyv); } return e; }
`,
    ["(6,75) TS7022", "(6,112) TS2722", "(6,122) TS2722"],
  ],
  // No signature of `two` takes one argument, so nothing has checked `e(1)`: `e` is `any` in the end.
  withWrongArgumentCount: [
    `declare const anyv: any;
declare function pick<T>(a: unknown, b: T): T;
declare function two(a: unknown, b: unknown): number;
export const o = { m() { let e; for (const x of [1, 2]) { e = pick(two(e(1)), anyv); } return e; } };
`,
    ["(4,68) TS2554"],
  ],
  // Neither function has a type parameter. `d` is read once in each call: it has no TS7034.
  withoutTypeParameters: [
    `declare const n: boolean;
declare function one(x: unknown, f: "drop"): null;
declare function bad(f: "drop", x: unknown): null;
export function f0() { let d = []; while (n) { one(d, 1); [d] = [bad(1, d)]; } }
`,
    ["(4,55) TS2345", "(4,60) TS2322", "(4,70) TS2345"],
  ],
  callbackWithoutTypeParameters: [
    `declare const n: boolean;
declare function one(x: unknown, f: "drop"): null;
declare function cbf(f: (x: number) => "drop", x: unknown): null;
export function f0() { let d = []; while (n) { one(d, 1); [d] = [cbf(y => 1, d)]; } }
`,
    ["(4,55) TS2345", "(4,60) TS2322", "(4,75) TS2322"],
  ],
};

// Programs that main checks as TypeScript does. They stay so.
const checkedAgain: Record<string, [program: string, errors: string[]]> = {
  // A cycle without a loop, with callbacks inside a callback: TS2345 is reported once.
  cycleWithoutLoop: [
    `declare function two<T>(f: (x: T) => T, g: (x: T) => T): T;
declare function take(x: number): number;
export function f1() { return take({ v: f1(), f: v => two(v => () => v, v => () => v) }); }
`,
    ["(3,17) TS7023", "(3,36) TS2345", "(3,50) TS7006"],
  ],
  // `y` is first checked while the function that is called at once has no signature. `cb` checks it again: `y` is `any`.
  readAnySignature: [
    `declare const n: number;
declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f0() { let d = null; for (let i = 0; i < n; i++) { d = gen(((p) => p)(cb(y => { y.foo; const k: never = y; return y; }, d))); } }
`,
    ["(4,110) TS2322"],
  ],
  // The first check of `(y, q = f()) => null` ends at a cycle. It stays, and so does what `cbo` reported around it in the
  // loop: no later resolution of `cbo` reports that `null` is not `any[]`.
  cutShortByCycle: [
    `declare function gen<T>(x: T): T;
declare function cbo<T>(o: { m(x: T): T }, x: T): T;
export function f() { let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = cbo({ m: (y, q = f()) => null }, d); } return d; }
`,
    ["(3,17) TS7023", "(3,72) TS7022", "(3,110) TS7022", "(3,122) TS2322"],
  ],
  // `((p) => p)(f0())` reads a signature that isn't there yet. The resolution of `two` isn't stored then, and its
  // callbacks are checked again: TS2345 is reported, and in the second program nothing is.
  notStoredAfterAnySignature: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function two<T>(f: (x: T) => T, g: (x: T) => T): T;
export function f0() { let d = null; while (c) { d;
 // @ts-expect-error TS7022
 const t = gen(d); d = [t]; while (c) { d = g(); } } return d; }
function g() { return two(({ a }) => a, v => ((p) => p)(f0())); }
`,
    ["(7,27) TS2345"],
  ],
  acceptedAfterAnySignature: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function two<T>(f: (x: T) => T, g: (x: T) => T): T;
export function f0() { let d = null; while (c) { d;
 // @ts-expect-error TS7022
 const t = gen(d); d = [t]; while (c) { d = gen(g()); } } return d; }
function g() { const r = two(v => [v], v => ((p, q) => p)(f0(), v)); return r; }
`,
    [],
  ],
  // What `f1` returns is asked for again while it's computed, from the loop. The answer of the inner request stays:
  // `any[]`, also where the callback's first look has read it.
  returnTypeFromInsideItsLoop: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
export function g(): number[] { return f1(); }
export function f1() { let d = []; do { d;
 // @ts-expect-error TS7022
 const t = cb2(d, y => f1()); d = [t]; } while (c); return d; }
`,
    [],
  ],
  returnTypeReadBeforeItsLoop: [
    `export const probe0 = f0()[0][0].zzz;
declare const c: boolean;
declare function cb<T>(f: (x: T) => T, x: T): T;
declare function need<T extends { k: number }>(x: T): T;
export function f0() { let b = 0; let d = null; do { d; const { v: t } = { v: need(need(cb(y => f0(), { v: d }))) }; d = [t]; } while (c); return [d, b] as const; }
`,
    ["(5,68) TS7022", "(5,89) TS2741", "(5,97) TS2741"],
  ],
  // The default of `q` asks for the signature of `cb` while the check in the loop visits the arguments of `cb`. That
  // answer isn't stored: in the end `d` doesn't fit `null`.
  signatureAskedForByDefaultOfParameter: [
    `declare const c: boolean;
declare const a: null;
declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare class Box<T> { constructor(v: T); v: T; map<U>(f: (v: T) => U): Box<U> }
export function f0() { let d = null; for (const x of [1, 2]) { const t0 = new Box(d).map(y => "keep"); while (c) { d = cb((y, q: never = y) => gen(a), d); if (c) { d = cb2(t0, p => [p]); } } } return [d]; }
`,
    ["(7,70) TS7022", "(7,127) TS2322", "(7,152) TS2345"],
  ],
  // Only the first look at what `async y => ..` returns reports TS1058: the awaited type of the union is computed once.
  awaitedTypeReportedByFirstLook: [
    `declare const c: boolean;
declare const bad: { then(a: number): void };
declare function gen<T>(x: T): T; declare function both<T, V>(a: T, b: V): T | V;
declare function cbk<T>(x: T, f: (x: T) => T): T;
declare function take(x: number): number;
declare class Box<T> { constructor(v: T); v: T; map<U>(f: (v: T) => U): Box<U> }
// @ts-expect-error
function h0_0() { let e = null; let b = 0; f0(); return take(new Box(e).map(async y => (c ? bad : f1()))); }
// @ts-expect-error
export function f0() { let b = true; let d = null; for (const x of [1, 2]) { b = both(f2(), 1); d = [b, h0_0()]; } return d; }
export function f1() { let b = null; let d: string | number = 1; do { if (c) { d; }
  d = both(d, cbk(d,
    async y =>
      // @ts-expect-error
      (c ? bad : gen(y))));
  // @ts-expect-error
  let t = both(d, b);
  // @ts-expect-error
  d = { v: t }; } while (c); return d; }
// @ts-expect-error
export function f2() { return f0(); }
`,
    ["(13,5) TS1058"],
  ],
  // `y => y.foo` is first checked after `((p) => p)(d)` read a signature that is not there yet. `cb2` checks it again: TS2339.
  propertyReadAfterAnySignature: [
    `declare function gen<T>(x: T): T;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
export function f1() { let b = null; let d: string | number = 1; for (const x of [1, 2]) { d = gen(f1()); b = cb2(((p) => p)(d), y => y.foo); const t = gen(d); d = [t]; } return [d, b]; }
`,
    ["(3,17) TS7023", "(3,137) TS2339", "(3,149) TS7022", "(3,161) TS2322"],
  ],
  // `o?.f1()` has a signature of its own. The first answer for what it returns stays, also from inside the loop of `f1`.
  optionalCallInsideItsLoop: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare const o: { f1: typeof f1 } | undefined;
export function g(): number[] | undefined { return o?.f1(); }
function f1() { let d = []; do { d;
 // @ts-expect-error TS7022
 const t = cb2(d, y => o?.f1()); d = [t]; } while (c); return d; }
`,
    [],
  ],
  // The same call after `f1()` has asked for what `f1` returns: the clone of its signature keeps its first answer.
  optionalCallAfterItsFunction: [
    `declare const c: boolean;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
declare const o: { f1: typeof f1 } | undefined;
export const first: unknown = f1();
export const r: number[] | undefined = o?.f1();
function f1() { let d = []; do { d;
 const t = cb2(d, y => o?.f1()); d = [t]; } while (c); return d; }
`,
    ["(7,8) TS7022"],
  ],
  // `need({ v: d })` is resolved inside its own resolution. The statement around it still assigns the type of `d = ..` last.
  assignedAroundResolutionInside: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function both<T, V>(a: T, b: V): T | V;
declare function need<T extends { k: number }>(x: T): T;
export const rf0 = f0();
export function f0() { let b = null; let d: string | number = 1; while (c) { (d = need({ v: d })).k; b = gen(d); const t = gen(d); d = [t]; d = both(f0(), d); } return b; }
`,
    ["(6,17) TS7023", "(6,79) TS2322", "(6,90) TS2353", "(6,120) TS7022", "(6,132) TS2322"],
  ],
  // An `instanceof` that fails is no call: nothing defers its operands.
  failedInstanceof: [
    `declare function takesNumber(n: number): number;
declare const ho: { [Symbol.hasInstance](value: string): value is string; [Symbol.hasInstance](value: number): value is number };
declare const o: { y: string }; declare let num: number;
// @ts-expect-error
takesNumber({ g: f1 });
function f1() {
  // @ts-expect-error
  return takesNumber({ g: f2 });
}
function f2() { return o instanceof (num = "s", ho); }
export {};
`,
    [],
  ],
  // The function that `(y, q = f0()) => ..` returns gets `z` from the return type of the contextual signature. A request for
  // what the callback returns, from inside the loop, does not come first.
  returnedFunctionAfterCycle: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function cbf<T>(f: (x: T) => (z: T) => T, x: T): T;
// @ts-expect-error TS7023, TS7022
export function f0() { let d = []; while (c) { d; const t = gen(d); d = [t]; while (c) { d = g(); } } return d; }
// @ts-expect-error TS7023, TS7024, TS7022
function g() { const d = null; return cbf((y, q = f0()) =>
  (z, w = f0()) => ((p) => p)(f0()), d); }
`,
    [],
  ],
  // The check of `(y, q = f0()) => b` ends at the cycle of `q`. It stays: `y` is `any[]` as in the first pass of the loop,
  // and in the end `d` does not fit it.
  cutShortByCycleOfDefault: [
    `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function cb2<T, U>(x: T, f: (x: T) => U): U;
export function f0() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; while (c) { d = cb2(d, (y, q = f0()) => b); } } return d; }
`,
    ["(4,17) TS7023", "(4,84) TS7022", "(4,125) TS2345", "(4,132) TS7022"],
  ],
  // The same with a callback that returns a function: each TS2345 that `cbf2` reported around that check is printed once.
  reportedAroundCheckThatWasCutShort: [
    `declare function gen<T>(x: T): T;
declare function cbf2<T, U>(x: T, f: (x: T) => (z: T) => U): U;
export function f0() { let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = gen(cbf2(d, (y, q = f0()) => { return (z, w = 1) => { return z; }; })); } return d; }
`,
    ["(3,17) TS7023", "(3,73) TS7022", "(3,110) TS2345", "(3,110) TS2345", "(3,114) TS7022"],
  ],
  // `() => 1` gets no parameter type from its contextual signature. What it returns is computed when `foo` asks for it.
  withoutParameters: [
    `declare function gen<T>(x: T): T;
declare class Box<V> { constructor(v: V); v: V; foo<T, U extends T>(t: T, t2: U): (x: T) => U }
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = d; d = [t, t]; d = new Box(d).foo(() => 1, () => "s"); } return b; }
`,
    ["(3,83) TS7022", "(3,136) TS2322"],
  ],
  // `() => any` has no parameter for `x`: its type comes from the initializer, and stays with the check of the callback.
  defaultPastContextualSignature: [
    `declare const c: boolean;
declare function both<T, V>(a: T, b: V): T | V;
declare class Box<V> { constructor(v: V); v: V; g6<T extends () => any>(x: T): T }
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { if (c) { d; } d = new Box(d).g6((x = 1) => { const s: string = x; return 0; }); let t = both(d, b); d = { v: t }; } return b; }
`,
    ["(4,125) TS2322", "(4,158) TS7022"],
  ],
};

// The errors are those of TypeScript 7.1.
test.concurrent.each(
  [storedAroundFirstCheck, acceptedByTypeScript, failedWhileLoopIsSeen, checkedAgain].flatMap(programs =>
    Object.entries(programs),
  ),
)("what stays of a call with a callback that a loop has resolved: %s", async (_, [program, errors]) => {
  expect(await check(program)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
});

// a.ts comes first and asks for what the function returns, so its check resolves the calls in the loop. The check of
// b.ts resolves them itself: `cbk` and `cb` fail there too, and `p` has the type of the first check. The last resolution
// of `num2` and of `o.m` chose a signature, so their arguments are checked. `num3` fails only in the check of a.ts, which
// reports what `e(1)` and `e()` are there.
const calledByAnotherFile = (statement: string) => `import "./a";
interface A { k: 1; next(): B }
interface B { k: 2; next(): C }
interface C { k: 3; next(): A }
declare const n: number;
declare const c: boolean;
declare const first: A;
declare const anyf: any;
declare function cbk<T>(x: T, f: (x: T) => T): T; declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let a: string | number = 1; let b: A | B | C = first; let d: string | number = 1; for (let i = 0; i < n; i++) { d = d.toString(); ${statement} const t1 = b.next().next(); a = anyf(t1); a = b.next(); } return [a, b, d] as const; }
`;
const chosenInAnotherFile = `import "./a";
declare function pick<T>(a: unknown, b: T): T;
declare function num2(x: number, y: unknown): number;
declare const anyv: any;
export function f() { let d = null; let e = null; for (const x of [1, 2]) { d; e; e = pick(num2(d, e()), anyv); d = pick(e, anyv); } return [d, e] as const; }
`;
const chosenLaterInAnotherFile = `import "./a";
interface A { k: 1; m(cb: (p: string) => number, x: number): number }
interface B { k: 2; m: any }
declare const c: boolean; declare const a: A; declare const bb: B; declare const anyv: any;
declare function pick<T>(a: unknown, b: T): T;
declare function both<T, V>(a: T, b: V): T | V;
export function f() { let d: string | number = 1; let o: A | B = a; while (c) { d = pick(both(o.m(p => p.length, "s"), d), anyv); o = pick(d, bb); } return d; }
`;
// The check of a.ts makes the first check of `p => [p]` and of `y => y`. They are published with what else that task
// found, so the check of b.ts doesn't make them again.
const publishedWithItsTask = `import "./a";
interface A { k: 1; next(): B } interface B { k: 2; next(): C } interface C { k: 3; next(): A }
declare const c: boolean; declare const first: A; declare const second: B;
declare function gen<T>(x: T): T; declare function g3<T>(xs: T[]): T; declare function cb<T>(f: (x: T) => T, x: T): T;
declare function pred<T, S extends T>(xs: T[], p: (v: T) => v is S): S[]; declare function take(x: number): number;
declare class Box<T> { constructor(v: T); v: T; map<U>(f: (v: T) => U): Box<U> }
export function f() { let d = []; let b: A | B = second; let a: A | B | C = first; for (const x of [1, 2]) { const t0 = gen({ v: g3([b]) }); switch (a.k) { case 1: { b = new Box(d).map(p => true); [b] = [take(t0)]; d = gen(a); while (c) { d = gen(cb(p => [p], t0)); d = pred({ v: d }, y => y); } } } } return [d, b] as const; }
`;
const failedOnlyInAnotherFile = `import "./a";
declare const anyv: any;
declare function gen<T>(x: T): T;
declare function pick<T>(a: unknown, b: T): T;
declare function num3(x: unknown, y: number, z: unknown): number;
export function f() { let d = []; let e; for (const x of [1, 2]) { const t9 = gen(d); d = [t9]; e = pick(num3(e(1), t9, e()), anyv); } return e; }
`;

// The errors are those of TypeScript 7.1. `skipLibCheck` gives each file a task of its own.
test.concurrent.each([
  [[], true],
  [["--threads=1"], true],
  [[], false],
  [["--threads=1"], false],
])("what the check of another file leaves of a call in a loop %j, skipLibCheck %j", async (args, skipLibCheck) => {
  const checkB = async (program: string) => {
    using dir = tempDir("check-reports-of-loops-around-cycles", {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck },
        files: ["b.ts"],
      }),
      "a.ts": `import { f } from "./b";\nexport const r = f();\n`,
      "b.ts": program,
    });
    const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", ...args], String(dir), {
      ...bunEnv,
      NO_COLOR: "1",
    });
    const told = (stdout + stderr).matchAll(
      /^b\.ts(\(\d+,\d+\)): error (TS\d+): (?:Type '(.*?)' is not assignable)?/gm,
    );
    return { errors: [...told].map(([, at, code, type]) => `${at} ${code}${type ? " " + type : ""}`), exitCode };
  };
  const programs = {
    deferred: calledByAnotherFile("if (c) { b = cbk({ v: b }, p => true); }"),
    readByItsCallback: calledByAnotherFile("if (c) { b = cbk({ v: b }, p => { const q: never = p; return true; }); }"),
    deferredInSwitch: calledByAnotherFile("switch (b.k) { case 2: { b = cb(p => true, { v: b }); } }"),
    readByItsCallbackInSwitch: calledByAnotherFile(
      "switch (b.k) { case 2: { b = cbk({ v: b }, p => { const q: never = p; return true; }); } }",
    ),
    chosen: chosenInAnotherFile,
    chosenLater: chosenLaterInAnotherFile,
    publishedWithItsTask,
    failedOnlyThere: failedOnlyInAnotherFile,
  };
  const told = await Promise.all(Object.values(programs).map(checkB));
  expect(Object.fromEntries(Object.keys(programs).map((name, i) => [name, told[i]]))).toEqual({
    deferred: {
      errors: [
        "(10,162) TS2322 { v: A | B | C; }",
        "(10,172) TS2322 A | B | C",
        "(10,185) TS2322 boolean",
        "(10,236) TS2322 A | B | C",
      ],
      exitCode: 1,
    },
    readByItsCallback: {
      errors: [
        "(10,162) TS2322 { v: A | B | C; }",
        "(10,172) TS2322 A | B | C",
        "(10,180) TS2345",
        "(10,193) TS2322 { v: A; }",
        "(10,268) TS2322 A | B | C",
      ],
      exitCode: 1,
    },
    deferredInSwitch: {
      errors: ["(10,178) TS2322 { v: B; }", "(10,190) TS2322 boolean", "(10,253) TS2322 A | B | C"],
      exitCode: 1,
    },
    readByItsCallbackInSwitch: {
      errors: [
        "(10,178) TS2322 { v: B; }",
        "(10,188) TS2353",
        "(10,196) TS2345",
        "(10,209) TS2322 { v: B; }",
        "(10,286) TS2322 A | B | C",
      ],
      exitCode: 1,
    },
    chosen: { errors: ["(5,97) TS2345", "(5,100) TS2721"], exitCode: 1 },
    chosenLater: { errors: ["(7,114) TS2345"], exitCode: 1 },
    publishedWithItsTask: {
      errors: [
        "(7,116) TS7022",
        "(7,167) TS2322 Box<boolean>",
        "(7,199) TS2322 number",
        "(7,216) TS2740",
        "(7,256) TS2741",
        "(7,278) TS2353",
      ],
      exitCode: 1,
    },
    failedOnlyThere: { errors: ["(6,74) TS7022", "(6,111) TS2722", "(6,121) TS2722"], exitCode: 1 },
  });
});

// The message of the error in a.ts names what `h` returns, so the check of a.ts resolves the calls of b.ts, and what
// they report there is dropped. The check of b.ts resolves them again, and checks their callbacks again.
const namedInAMessageOfAnotherFile = {
  keptError: `declare const c: boolean;
declare function gen<T>(x: T): T;
declare function wrap<T>(f: (x: T) => T): T;
declare function take(x: number): number;
function f0() { let d = []; while (c) { d; const t = gen(d); d = [t]; while (c) { d = g(); } } return d; }
function g() { return wrap(p => [p]); }
function h() { return take({ m: f0 }); }
`,
  noOtherError: `declare const l: object;
declare function gen<T>(x: T): T;
declare function both<T, V>(a: T, b: V): T | V;
declare function cbk<T>(x: T, f: (x: T) => T): T;
declare function take(x: number): number;
function f0() { let b = true; let d = []; for (const k in l) { b = both(d, b); d = cbk(d, ({ v }) => v); const t2 = gen(d); d = [t2]; } return b; }
function h() { return take({ m: f0 }); }
`,
};

// The errors are those of TypeScript 7.1.
test.concurrent.each([[[]], [["--threads=1"]]])(
  "what a message about another file's function leaves of a call in a loop %j",
  async args => {
    const checkBoth = async (program: string) => {
      using dir = tempDir("check-reports-of-loops-around-cycles", {
        "tsconfig.json": JSON.stringify({ ...JSON.parse(tsconfig), files: ["a.ts", "b.ts"] }),
        "a.ts": `const x: number = { p: h };\n`,
        "b.ts": program,
      });
      const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", ...args], String(dir), {
        ...bunEnv,
        NO_COLOR: "1",
      });
      const told = (stdout + stderr).matchAll(/^([ab]\.ts\(\d+,\d+\)): error (TS\d+)/gm);
      return { errors: [...told].map(([, at, code]) => `${at} ${code}`), exitCode };
    };
    const told = await Promise.all(Object.values(namedInAMessageOfAnotherFile).map(checkBoth));
    expect(Object.fromEntries(Object.keys(namedInAMessageOfAnotherFile).map((name, i) => [name, told[i]]))).toEqual({
      keptError: { errors: ["a.ts(1,7) TS2322", "b.ts(5,83) TS2322", "b.ts(7,28) TS2345"], exitCode: 1 },
      noOtherError: { errors: ["a.ts(1,7) TS2322", "b.ts(6,64) TS2322", "b.ts(7,28) TS2345"], exitCode: 1 },
    });
  },
);

// A loop resolves each call of a chain from its temporary types, and the check of the statement resolves each once more.
// Nothing resolves a link again for each link around it: 200 chains of 25 links took 10 times the instructions then.
test.skipIf(isDebug || isASAN).each([
  ["callbacks", "declare const xs: number[];", "number[]", "xs", ".map(x => x + 1)"],
  ["methods", "declare const s: string;", "number", "s", ".trim()"],
])("a chain of %s costs in a loop about what it costs without the loop", async (_, declaration, other, start, link) => {
  const measure = async (head: string) => {
    const chain = `${start}${Buffer.alloc(25 * link.length, link)}`;
    const text = (i: number) =>
      `export function f${i}() { let v: string | ${other} | undefined = ""; ${head} { v; v = ${chain}; v; } return v; }\n`;
    using dir = tempDir("check-reports-of-loops-around-cycles", {
      "tsconfig.json": tsconfig,
      "main.ts": `declare const c: boolean; ${declaration}\n${Array.from({ length: 200 }, (_, i) => text(i)).join("")}`,
    });
    return await measureCommand(String(dir), [bunExe(), "check", "--no-pretty"], longLimit, {
      ...bunEnv,
      NO_COLOR: "1",
    });
  };
  const [inLoop, withoutLoop] = [await measure("while (c)"), await measure("if (c)")];
  const unit = inLoop.instructions && withoutLoop.instructions ? "instructions" : "processorMicroseconds";
  expect(inLoop[unit]! / withoutLoop[unit]!).toBeLessThan(4);
});
