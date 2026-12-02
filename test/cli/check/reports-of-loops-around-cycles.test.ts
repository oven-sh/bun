// What is reported while a loop is analyzed stays reported, also under a name that turns out to be made from itself: nothing is checked again with the same types.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

const program = `interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const n: number; declare const c: boolean; declare const l: L; declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
export function spread(b: any) { let a = []; let d = []; for (let i = 0; i < n; i++) { a = [...a, d]; d = d.slice(1); var t = [...a, b]; a = over(t as any); } }
export function tested() { let a; let b: L | undefined = l; let d = []; for (let i = 0; i < n; i++) { if (d) { b = b!.pick(d as never as unknown); } let t = d.concat(1 as any); d = over(t as any); a = b.toString(); d = [...d, a]; } }
export function copied() { let a = []; let b; for (let i = 0; i < n; i++) { b = b; a = a.filter(Boolean); let t = b; if (c) b = t; b = l.pick(b); if (a === null) continue; const u = a.toString(); b = u; } }
`;

// The errors are those of TypeScript 7.0.2.
test("what a loop reports around names that are made from themselves", async () => {
  using dir = tempDir("check-reports-of-loops-around-cycles", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty"], String(dir), { ...bunEnv, NO_COLOR: "1" });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect([...told].map(([, at, code]) => `${at} ${code}`)).toEqual([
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

// The first line of each error that `bun check` prints for `files`, and the exit code: a check that crashed reports no error.
const checked = async (files: Record<string, string>, ...flags: string[]) => {
  using dir = tempDir("check-loops-evaluated-once", { "tsconfig.json": tsconfig, ...files });
  const cmd = [bunExe(), "check", "--no-pretty", ...flags];
  const { stdout, stderr, exitCode } = await run(cmd, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = (stdout + stderr).matchAll(/^(\S+\(\d+,\d+\)): error (TS\d+: .*)$/gm);
  return { errors: [...errors].map(([, at, error]) => `${at} ${error}`), exitCode };
};

const declarations = `interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const n: number; declare const c: boolean; declare const l: L; declare const p: Promise<L>;
declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
declare function id<T>(x: T): T; declare function first<T>(x: T[]): T; declare function both<T>(x: T, y: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
declare class K<T> { constructor(x: T); m(): T; static of<U>(x: U): K<U>; }
`;

// While it analyzes a loop, TypeScript evaluates each of these once. A second evaluation finds what the first one has changed: the type that
// a name was given meanwhile, or the type of a loop that is known by then.
const evaluatedOnce = {
  // The call of the statement takes the signature that a resolution of the same call inside it has assigned, where T is boolean | undefined,
  // and `b = ..` is checked with that one.
  "a.ts": `${declarations}export async function f3(q: any) { let a = undefined; let b = [];  for (const x of [1, 2]) { do { if (c) { b = cb(x => x, a); } a = cb(x => b, a); if (b) { a = a!.pick(b as never as unknown); } } while (c); var t32 = [...a, b]; a = over(t32 as any); } return [a, b]; }
`,
  // `t35` is read twice in one pass over the loop. The second read gets what the first one returned, not the `any` that the name has since.
  "b.ts": `${declarations}export function f5() { let e: any; let b = []; let a = []; var d;  for (const k in l) { e = \`\${d}\`; let t35 = a; if (c) a = t35; d = typeof a === "string" ? a.length : a; const t38 = over(b); a = [t38]; for (const x of [1, 2]) { b.push(d); const t41 = a as any; d = t41; } } return e; }
`,
  // getQuickTypeOfExpression checks the callee `e.toFixed` once, and the check of the call that follows finds the loop as that left it: `e`
  // is a `never` of a loop that isn't known yet, nothing is reported for it, and `d` is `void` at the `for..of`.
  "c.ts": `${declarations}export function f1(q: L) { let e = l; let b = [] as any[]; let a: any;  do {  } while (c);  }
export function f5() { let e = undefined; var d; let a = undefined; let b = [] as any[];  for (const k in l) { a ||= a; for (const x of d) { a = x; } let t61 = d; if (c) d = t61; if (typeof e === "number") { d = e.toFixed(); } else { d = e; } if (c) { const t64 = f1(e); d = t64; } }  }
`,
  // The same where the call is the initializer of a declaration.
  "d.ts": `${declarations}export function f1(q: L) { let e = l; let b = [] as any[]; let a: any;  do {  } while (c);  }
export function f5() { let e = undefined; var d; let a = undefined; let b = [] as any[];  for (const k in l) { a ||= a; for (const x of d) { a = x; } let t61 = d; if (c) d = t61; if (typeof e === "number") { const t70 = e.toFixed(); d = t70; } else { d = e; } if (c) { const t64 = f1(e); d = t64; } }  }
`,
  // The same for an awaited call, a `new` and the default of a binding element.
  "kinds.ts": `interface L { v: number } declare const c: boolean; declare const l: L; declare const n: number; declare const src: { t?: string; u?: any[] };
declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean; declare function ctor(x: unknown): new () => any[];
export function f1(q: L) { let e = l; let b = [] as any[]; let a: any;  do {  } while (c);  }
export async function onceAwait() { let e = undefined; var d; let a = undefined; for (const k in l) { a ||= a; for (const x of d) { a = x; } let t61 = d; if (c) d = t61; if (typeof e === "number") { d = await e.toFixed(); } else { d = e; } if (c) { const t64 = f1(e); d = t64; } } }
export function onceNew() { let e = undefined; var d; let a = undefined; for (const k in l) { a ||= a; for (const x of d) { a = x; } let t61 = d; if (c) d = t61; if (typeof e === "number") { d = new e.toFixed(); } else { d = e; } if (c) { const t64 = f1(e); d = t64; } } }
export function onceDefault() { let e = undefined; var d; let a = undefined; for (const k in l) { a ||= a; for (const x of d) { a = x; } let t61 = d; if (c) d = t61; if (typeof e === "number") { const { t = e.toFixed() } = src; d = t; } else { d = e; } if (c) { const t64 = f1(e); d = t64; } } }
`,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent("what a loop reports of expressions that it evaluates once", async () => {
  const [onAnyThreads, onOneThread, inBuild] = await Promise.all([
    checked(evaluatedOnce),
    checked(evaluatedOnce, "--threads=1"),
    // A build still checks the callee of a quick type a second time, so it is asked about the first two only.
    checked(evaluatedOnce, "--aot", "./a.ts", "./b.ts"),
  ]);
  const expected = {
    errors: [
      "a.ts(7,59) TS7034: Variable 'b' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "a.ts(7,108) TS2322: Type 'boolean | undefined' is not assignable to type 'any[]'.",
      "a.ts(7,141) TS2322: Type 'any[]' is not assignable to type 'boolean | undefined'.",
      "a.ts(7,141) TS7005: Variable 'b' implicitly has an 'any[]' type.",
      "a.ts(7,164) TS2339: Property 'pick' does not exist on type 'boolean'.",
      "a.ts(7,212) TS7022: 't32' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(7,105) TS7022: 't35' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(7,160) TS2339: Property 'length' does not exist on type 'never'.",
      "b.ts(7,178) TS7022: 't38' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "c.ts(8,137) TS2488: Type 'void' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "c.ts(8,215) TS2339: Property 'toFixed' does not exist on type 'never'.",
      "c.ts(8,268) TS2345: Argument of type 'undefined' is not assignable to parameter of type 'L'.",
      "d.ts(8,137) TS2488: Type 'void' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "d.ts(8,285) TS2345: Argument of type 'undefined' is not assignable to parameter of type 'L'.",
      "kinds.ts(4,128) TS2488: Type 'void' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "kinds.ts(4,212) TS2339: Property 'toFixed' does not exist on type 'never'.",
      "kinds.ts(4,265) TS2345: Argument of type 'undefined' is not assignable to parameter of type 'L'.",
      "kinds.ts(5,120) TS2488: Type 'void' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "kinds.ts(5,202) TS2339: Property 'toFixed' does not exist on type 'never'.",
      "kinds.ts(5,255) TS2345: Argument of type 'undefined' is not assignable to parameter of type 'L'.",
      "kinds.ts(6,124) TS2488: Type 'void | string' must have a '[Symbol.iterator]()' method that returns an iterator.",
      "kinds.ts(6,278) TS2345: Argument of type 'undefined' is not assignable to parameter of type 'L'.",
    ],
    exitCode: 1,
  };
  const ofFirstTwo = { errors: expected.errors.filter(error => /^[ab]\.ts/.test(error)), exitCode: 1 };
  expect({ onAnyThreads, onOneThread, inBuild }).toEqual({
    onAnyThreads: expected,
    onOneThread: expected,
    inBuild: ofFirstTwo,
  });
});

// TypeScript rejects the first program with one error, at the callee `b!.go`. With a second evaluation of that callee nothing was
// reported, and the check found no type error.
const rejected = `interface L { go(): L }
declare const l: L; declare const c: boolean;
export function f() { let a = undefined; let e: L | string = l; let b = undefined; for (const x of [1, 2]) { if (e === null) e = l; else e = (b = e).toString(); if (typeof b === "number") { } else { } while (c) { } var t28 = b!.go(); a = t28; const t29 = (a = a).toString(); e = t29; } }
`;

// TypeScript accepts the second one: each directive has an error below it. It is `c.ts` from above, and without the TS2488 of
// the `for..of` its directive was the error.
const accepted = `interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const c: boolean; declare const l: L;
export function f1(q: L) { let e = l; let b = [] as any[]; let a: any;  do {  } while (c);  }
export function f5() { let e = undefined; var d; let a = undefined; let b = [] as any[];
  for (const k in l) { a ||= a;
    // @ts-expect-error
    for (const x of d) { a = x; }
    let t61 = d; if (c) d = t61;
    // @ts-expect-error
    if (typeof e === "number") { d = e.toFixed(); } else { d = e; }
    // @ts-expect-error
    if (c) { const t64 = f1(e); d = t64; } }  }
`;

test.concurrent("the exit code of a check of a loop that evaluates an expression once", async () => {
  const [ofRejected, ofAccepted] = await Promise.all([
    checked({ "main.ts": rejected }),
    checked({ "main.ts": accepted }),
  ]);
  expect({ ofRejected, ofAccepted }).toEqual({
    ofRejected: {
      errors: ["main.ts(3,229) TS2339: Property 'go' does not exist on type 'string | L'."],
      exitCode: 1,
    },
    ofAccepted: { errors: [], exitCode: 0 },
  });
});

// getQuickTypeOfExpression checks the callee of a call, and nothing checks it a second time for the loop. So what only that check can
// tell is reported where the callee is evaluated: each error that follows from a type that a name has only while the loop is analyzed.
const callees = {
  // In the first four `last` is `never` only then, so only that check can tell that `last.next = item` assigns to it. In `once` a second
  // check of `a ??= e` would find `e` with the type of a later pass and tell the same assignment again. In `text` it would print
  // another type for `a`.
  "assignments.ts": `interface Item { next: Item | null; self(): Item; over(x: string): Item; over(x: number): Item }
declare const more: boolean; declare const item: Item; declare function one(x: unknown): Item;
export function quick() { let last: Item | null = null; while (more) { if (last === null) last = item; else last = (last.next = item).self(); } }
export function overloaded() { let last: Item | null = null; while (more) { if (last === null) last = item; else last = (last.next = item).over(1); } }
export function declared() { let last: Item | null = null; while (more) { if (last === null) last = item; else { const t = (last.next = item).self(); last = t; } } }
export function declaredOverloaded() { let last: Item | null = null; while (more) { if (last === null) last = item; else { const t = (last.next = item).over(1); last = t; } } }
export function nothing() {}
export function once() { let a: Item | null = null; let e; while (more) { a = (a ??= e).toString(); e = one(nothing(a)).self(); } }
export function text() { let a: string | number = "s"; let e; do { e = (a.next = item).self(); a = one(nothing(e)).self(); } while (more); }
`,
  // `typeof e` in a type argument or an assertion.
  "types.ts": `interface L { v: number }
interface Box<T extends L | null | undefined> { get(): T; self(): Box<T> }
declare const c: boolean; declare const n: number;
declare function id<T>(x: T): T; declare class K<T> { constructor(x: T); m(): T }
export function asserted(b: any) { let e: string | number = "s"; while (c) { e = (b as Box<typeof e>).get(); if (c) e = n; } }
export function argument(b: any) { let e: string | number = "s"; while (c) { e = id<Box<typeof e>>(b).get(); if (c) e = n; } }
export function constructed(b: any) { let e: string | number = "s"; while (c) { e = new K<Box<typeof e>>(b).m().get(); if (c) e = n; } }
export function chained(b: any) { let e: string | number = "s"; while (c) { e = (b as Box<typeof e>).self().self().get(); if (c) e = n; } }
`,
  // A call, a `new` or a tagged template whose target can't be called or constructed then.
  "calls.ts": `interface Item { self(): Item; pF(): () => Item }
declare const more: boolean; declare const item: Item; declare const fn: () => void; declare const Ctor: new () => Item;
export function callee() { let v: string | (() => Item) = "a"; while (more) { const tq = (v(), item).pF(); v = tq; } }
export function construct() { let C: string | (new () => Item) = Ctor; while (more) { const tq = (more ? "a" : (C(), Ctor)).valueOf(); C = tq; } }
export function plain() { let f: string | (() => void) = fn; while (more) { const tq = (more ? "a" : (new f(), fn)).valueOf(); f = tq; } }
export function tagged() { let v: string | (() => Item) = "a"; while (more) { const tq = (more ? fn : (v\`a\`, "a")).valueOf(); v = tq; } }
`,
  // A function that is tested for truthiness.
  "conditions.ts": `interface Item { next: Item | null; self(): Item; make(): F | null }
type F = () => Item;
declare const more: boolean; declare const item: Item; declare const fn: F; declare class K { make(): F | null }
export function andLeft() { let g: F | null = fn; while (more) { g = (g && item).make(); } }
export function condTest() { let g: F | null = fn; while (more) { g = (g ? item : item).make(); } }
export function andLeftNew() { let g: F | null = fn; while (more) { g = new (g && K)().make(); } }
export function andLeftDeclared() { let g: F | null = fn; while (more) { const t = (g && item).make(); g = t; } }
`,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent("what the callee of a call reports while a loop is analyzed", async () => {
  expect(await checked(callees)).toEqual({
    errors: [
      "assignments.ts(3,117) TS2322: Type 'Item' is not assignable to type 'never'.",
      "assignments.ts(4,122) TS2322: Type 'Item' is not assignable to type 'never'.",
      "assignments.ts(5,125) TS2322: Type 'Item' is not assignable to type 'never'.",
      "assignments.ts(6,130) TS7022: 't' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "assignments.ts(6,135) TS2322: Type 'Item' is not assignable to type 'never'.",
      "assignments.ts(8,75) TS2322: Type 'string' is not assignable to type 'Item'.",
      "assignments.ts(8,79) TS2532: Object is possibly 'undefined'.",
      "assignments.ts(8,80) TS2322: Type 'Item | undefined' is not assignable to type 'Item | null'.",
      "assignments.ts(8,117) TS2554: Expected 0 arguments, but got 1.",
      "assignments.ts(9,75) TS2339: Property 'next' does not exist on type 'string | number'.",
      "assignments.ts(9,96) TS2322: Type 'Item' is not assignable to type 'string | number'.",
      "assignments.ts(9,112) TS2554: Expected 0 arguments, but got 1.",
      "calls.ts(3,91) TS2349: This expression is not callable.",
      "calls.ts(3,91) TS2349: This expression is not callable.",
      "calls.ts(4,93) TS7022: 'tq' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "calls.ts(4,113) TS2349: This expression is not callable.",
      "calls.ts(4,113) TS2348: Value of type 'new () => Item' is not callable. Did you mean to include 'new'?",
      "calls.ts(5,83) TS7022: 'tq' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "calls.ts(5,103) TS7009: 'new' expression, whose target lacks a construct signature, implicitly has an 'any' type.",
      "calls.ts(5,107) TS2351: This expression is not constructable.",
      "calls.ts(6,85) TS7022: 'tq' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "calls.ts(6,104) TS2349: This expression is not callable.",
      "calls.ts(6,104) TS2349: This expression is not callable.",
      "calls.ts(6,104) TS2695: Left side of comma operator is unused and has no side effects.",
      "conditions.ts(4,70) TS2531: Object is possibly 'null'.",
      "conditions.ts(4,71) TS2774: This condition will always return true since this function is always defined. Did you mean to call it instead?",
      "conditions.ts(5,72) TS2774: This condition will always return true since this function is always defined. Did you mean to call it instead?",
      "conditions.ts(6,77) TS2531: Object is possibly 'null'.",
      "conditions.ts(6,78) TS2774: This condition will always return true since this function is always defined. Did you mean to call it instead?",
      "conditions.ts(7,80) TS7022: 't' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "conditions.ts(7,84) TS2531: Object is possibly 'null'.",
      "types.ts(5,92) TS2344: Type 'string' does not satisfy the constraint 'L'.",
      "types.ts(5,92) TS2344: Type 'string | number' does not satisfy the constraint 'L | null | undefined'.",
      "types.ts(6,89) TS2344: Type 'string' does not satisfy the constraint 'L'.",
      "types.ts(6,89) TS2344: Type 'string | number' does not satisfy the constraint 'L | null | undefined'.",
      "types.ts(7,95) TS2344: Type 'string' does not satisfy the constraint 'L'.",
      "types.ts(7,95) TS2344: Type 'string | number' does not satisfy the constraint 'L | null | undefined'.",
      "types.ts(8,91) TS2344: Type 'string' does not satisfy the constraint 'L'.",
      "types.ts(8,91) TS2344: Type 'string | number' does not satisfy the constraint 'L | null | undefined'.",
    ],
    exitCode: 1,
  });
});

const checkedWhereEvaluated = {
  // `t satisfies ..` is evaluated with the type that `t` has while the loop is analyzed, and is checked with that type.
  "satisfies.ts": `interface L { pick(x: string): number; pick(x: number): string; pick(x: unknown): L; at(i: number): L }
declare const l: L; declare function one(x: unknown): L;
export function f() { let a: string | number = "s"; let b; for (const k in l) { b = one(a)?.at(1); var t = l?.pick(b); a = t satisfies string | number; } }
`,
  // No overload of `pick2` matches. The pass that finds out why evaluates `a = one(e).go()` again, and what that evaluation
  // reports is no second reason.
  "overload.ts": `interface L { go(): L }
declare const c: boolean; declare const l: L;
declare function one(x: unknown): L;
declare function pick2(a: unknown, b: L | null): L; declare function pick2(a: string, b: unknown): number;
export function f() { let a = [] as any[]; let e: L | string | number = l; while (c) { e = pick2(a = one(e).go(), a); } }
`,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent("what an expression reports that a loop evaluates in another check", async () => {
  expect(await checked(checkedWhereEvaluated)).toEqual({
    errors: [
      "overload.ts(5,98) TS2740: Type 'L' is missing the following properties from type 'any[]': length, pop, push, concat, and 35 more.",
      "overload.ts(5,98) TS2769: No overload matches this call.",
      "satisfies.ts(3,104) TS7022: 't' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "satisfies.ts(3,126) TS1360: Type 'L' does not satisfy the expected type 'string | number'.",
    ],
    exitCode: 1,
  });
});

// A call keeps the signature that its first resolution with no loop below it finds.
// - `under`: `first(a)` is resolved under the resolution of `t22`, with a loop below that. The check of its own statement resolves it
//   again, and that signature is the one that stays.
// - `inside`: while `cb(x => x, d)` is resolved, a resolution of the same call inside it stores the signature. What the resolution
//   around it reports comes from a second check of `x => x` in context, and isn't told.
// - `own`: no resolution inside `first(e)` stores a signature. What its own resolution reports is told.
const calls = `interface L { v: number; go(): L; pick(x: string): number; pick(x: number): string; pick(x: unknown): L }
declare const n: number; declare const c: boolean; declare const l: L;
declare function over(x: string): number; declare function over(x: number): string; declare function over(x: unknown): boolean;
declare function first<T>(x: T[]): T; declare function both<T>(x: T, y: T): T; declare function cb<T>(f: (x: T) => T, x: T): T;
export function under(q: any) { let d = undefined; let b: L | undefined = l; let e = []; let a = []; do { e = e; a = a.filter(Boolean); a = first(a); a = over(a); e = both(b, d); while (c) { let t21 = over(a); a = [t21]; } const t22 = typeof a === "string" ? a : n; b = t22; } while (c); }
export function inside() { let d: L | undefined = l; let a: L | string | number | L[] = l; let b: L | null = null; for (const k in l) { try { a = cb(x => x, d); a = [b]; } finally { b = a; } var t15 = a.go().pick(b); if (c) b = t15; d ||= b; } }
export function own(b: any) { let e: string | number = "s"; while (c) { b = first(e); let t = l.pick(e); e = t; } }
`;

// The errors are those of TypeScript 7.0.2.
test.concurrent("which signature a call keeps that is resolved while a loop is analyzed", async () => {
  expect(await checked({ "main.ts": calls })).toEqual({
    errors: [
      "main.ts(5,94) TS7034: Variable 'a' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "main.ts(5,118) TS7005: Variable 'a' implicitly has an 'any[]' type.",
      "main.ts(5,151) TS2322: Type 'boolean' is not assignable to type 'any[]'.",
      "main.ts(5,164) TS2322: Type 'L | undefined' is not assignable to type 'any[]'.",
      "main.ts(5,196) TS7022: 't21' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "main.ts(5,267) TS2322: Type 'number' is not assignable to type 'L'.",
      "main.ts(6,143) TS2322: Type 'L | undefined' is not assignable to type 'string | number | L[] | L'.",
      "main.ts(6,158) TS2345: Argument of type 'L | undefined' is not assignable to parameter of type 'L'.",
      "main.ts(6,167) TS2322: Type 'L | null' is not assignable to type 'L'.",
      "main.ts(6,183) TS2322: Type 'string | number | L[] | L' is not assignable to type 'L | null'.",
      "main.ts(6,196) TS7022: 't15' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "main.ts(6,204) TS2339: Property 'go' does not exist on type 'string | number | L[] | L'.",
      "main.ts(6,234) TS2322: Type 'L | null' is not assignable to type 'L | undefined'.",
      "main.ts(7,83) TS2345: Argument of type 'string | number' is not assignable to parameter of type 'any[]'.",
      "main.ts(7,91) TS7022: 't' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
    exitCode: 1,
  });
});

// No loop is analyzed here, and each resolution tells what it found. A message about `this.nope` or about `api.b` prints the type of
// `api`, and with it the return type of `invoke`, so the call in it is resolved inside its own resolution.
const withoutLoop = {
  "message.ts": `declare function make(f: unknown, n: number): object;
const api = {
    invoke(func: unknown) {
        return make(this.nope || func, "x");
    },
};
api.b;
export {};
`,
  // The same, where each error is expected.
  "directives.ts": `declare function make(f: unknown, n: number): object;
const api = {
    invoke(func: unknown) {
        return make(
            // @ts-expect-error
            this.nope || func,
            // @ts-expect-error
            "x");
    },
};
// @ts-expect-error
api.b;
export {};
`,
  // The resolution inside is two messages deep and reports nothing.
  "overloads.ts": `declare function over(x: string): number;
declare function over(x: number): string;
declare function inner(a: never): boolean;

export function F() {
  let v: string | number = 0;
  v = over(inner([g]));
  return v;
}
export function g() { return inner([F]); }
`,
};

// The errors are those of TypeScript 7.0.2.
test.concurrent("what a call reports that is resolved inside its own resolution without a loop", async () => {
  expect(await checked(withoutLoop)).toEqual({
    errors: [
      "message.ts(4,26) TS2339: Property 'nope' does not exist on type '{ invoke(func: unknown): object; }'.",
      "message.ts(4,40) TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
      "message.ts(7,5) TS2339: Property 'b' does not exist on type '{ invoke(func: unknown): object; }'.",
      "overloads.ts(7,12) TS2769: No overload matches this call.",
      "overloads.ts(7,18) TS2345: Argument of type '(() => boolean)[]' is not assignable to parameter of type 'never'.",
      "overloads.ts(10,36) TS2345: Argument of type '(() => never)[]' is not assignable to parameter of type 'never'.",
    ],
    exitCode: 1,
  });
});
