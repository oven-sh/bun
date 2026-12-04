// What is reported while a loop is analyzed stays reported, also under a name that turns out to be made from itself: nothing is checked again with the same types.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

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
// And a call that no candidate accepted is deferred with its arguments, whichever of those resolutions failed.
const assignedOnce = `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = gen(cb(y => b, d)); } return b; }
`;
const assignedOnceInEachCall = `declare function gen<T>(x: T): T;
declare function cb<T>(f: (x: T) => T, x: T): T;
export function f() { let b = 0; let d = null; for (const x of [1, 2]) { d; const t = gen(d); d = [t]; d = gen(cb(y => b, d)); d = gen(cb(y => b, d)); } return b; }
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
  const programs = { assignedOnce, assignedOnceInEachCall, assignedOnceWithoutErrors, deferredCall, returnedOnce };
  const told = await Promise.all(Object.values(programs).map(check));
  expect(Object.fromEntries(Object.keys(programs).map((name, i) => [name, told[i]]))).toEqual({
    assignedOnce: { errors: ["(3,83) TS7022", "(3,120) TS2322"], exitCode: 1 },
    assignedOnceInEachCall: { errors: ["(3,83) TS7022", "(3,120) TS2322", "(3,144) TS2322"], exitCode: 1 },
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
// The callback was checked while the immediately invoked function around its call had no signature yet.
const inImmediatelyInvoked = `declare const n: number;
declare function gen<T>(x: T): T;
declare function over(x: number): string;
declare function over(x: string): number;
declare function over(x: unknown): boolean;
declare function cbt<T>(f: (this: T, x: T) => T, x: T): T;
export function f0() { let d = null; const later = (q: any) => d; for (let i = 0; i < n; i++) { const t = over(d); d = ((p) => p)(t); d = gen(((p) => p)(cbt(([y]) => gen(d), d))); } }
`;
// A cycle without a loop: the next check starts from a clean state.
const withoutLoop = `declare function both<T, V>(a: T, b: V): V;
declare function lit<T>(x: T, f: (v: T) => "keep" | "drop"): T;
export function f() { return both(f(), lit(1, v => "keep")); }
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
    inImmediatelyInvoked,
    withoutLoop,
    failedThenChosen,
  };
  const told = await Promise.all(Object.values(programs).map(check));
  expect(Object.fromEntries(Object.keys(programs).map((name, i) => [name, told[i]]))).toEqual({
    reportedByFirstLook: { errors: ["(6,110) TS1058", "(6,132) TS7022"], exitCode: 1 },
    behindNonNull: { errors: ["(4,97) TS7022", "(4,129) TS2345"], exitCode: 1 },
    behindSatisfies: { errors: ["(5,97) TS7022", "(5,144) TS2322"], exitCode: 1 },
    inImmediatelyInvoked: {
      errors: ["(7,28) TS7034", "(7,64) TS7005", "(7,159) TS2488", "(7,171) TS7005"],
      exitCode: 1,
    },
    withoutLoop: { errors: ["(3,17) TS7023"], exitCode: 1 },
    failedThenChosen: { errors: ["(4,97) TS2345", "(4,100) TS2721"], exitCode: 1 },
  });
});

// a.ts comes first and asks for what the function returns, so its task resolves the calls in the loop, and b.ts finds
// the type of a call without resolving it. It also finds that the last resolution of `cbk` failed, and doesn't walk
// into `p => true`. The last resolution of `num2` chose its signature, so `e()` is checked.
const deferredByAnotherFile = `import "./a";
interface A { k: 1; next(): B }
interface B { k: 2; next(): C }
interface C { k: 3; next(): A }
declare const n: number;
declare const c: boolean;
declare const first: A;
declare const anyf: any;
declare function cbk<T>(x: T, f: (x: T) => T): T;
export function f() { let a: string | number = 1; let b: A | B | C = first; let d: string | number = 1; for (let i = 0; i < n; i++) { d = d.toString(); if (c) { b = cbk({ v: b }, p => true); } const t1 = b.next().next(); a = anyf(t1); a = b.next(); } return [a, b, d] as const; }
`;
const chosenInAnotherFile = `import "./a";
declare function pick<T>(a: unknown, b: T): T;
declare function num2(x: number, y: unknown): number;
declare const anyv: any;
export function f() { let d = null; let e = null; for (const x of [1, 2]) { d; e; e = pick(num2(d, e()), anyv); d = pick(e, anyv); } return [d, e] as const; }
`;

// The errors are those of TypeScript 7.1. `skipLibCheck` gives each file a task of its own.
test.concurrent.each([[[]], [["--threads=1"]]])(
  "what the check of another file found out about a call in a loop %j",
  async args => {
    const checkB = async (program: string) => {
      using dir = tempDir("check-reports-of-loops-around-cycles", {
        "tsconfig.json": JSON.stringify({
          compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, skipLibCheck: true },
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
    const [deferred, chosen] = await Promise.all([checkB(deferredByAnotherFile), checkB(chosenInAnotherFile)]);
    expect({ deferred, chosen }).toEqual({
      deferred: {
        errors: [
          "(10,162) TS2322 { v: A | B | C; }",
          "(10,172) TS2322 A | B | C",
          "(10,185) TS2322 boolean",
          "(10,236) TS2322 A | B | C",
        ],
        exitCode: 1,
      },
      chosen: { errors: ["(5,97) TS2345", "(5,100) TS2721"], exitCode: 1 },
    });
  },
);
