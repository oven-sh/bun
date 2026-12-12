import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
  },
});

async function check(files: Record<string, string>, threads: number) {
  using dir = tempDir("check-parameter-types-in-cycles", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from((stdout + stderr).matchAll(/(\w+\.ts\(\d+,\d+\)): error (TS\d+)/g), m => `${m[1]} ${m[2]}`);
  return { errors: errors.sort(), exitCode };
}

// [title, program, errors]
const programs: [string, string | Record<string, string>, string[]][] = [
  [
    "a call that the check of its callee resolves",
    `interface Box<A, E = never> { readonly value: A; readonly error: E }
declare function wrap<A>(f: () => A): Box<{ a: A }, unknown>;
declare function only<A>(box: Box<A>): Box<A>;
declare function make<T extends Record<string, () => Box<any, any>>>(create: () => T): T;
export const service = make(() => ({
  first: () => only(service.second()),
  second: () => wrap(() => service.first()),
}));
`,
    ["a.ts(6,3) TS7023", "a.ts(7,22) TS7024", "a.ts(7,3) TS7023"],
  ],
  [
    "a call with the wrong argument after the cycle is found in a pattern's default",
    "function f1({ q0 = f4(f2(f1())) } = {}) { return q0 ? q0 : f1(1); }",
    ["a.ts(1,10) TS7023", "a.ts(1,15) TS7022", "a.ts(1,20) TS2304", "a.ts(1,23) TS2304", "a.ts(1,63) TS2559"],
  ],
  [
    "a method whose pattern's default calls it",
    "class C { m({ q0 = f4(this.m()) } = {}) { return q0 ? q0 : this.m(1); } }",
    ["a.ts(1,11) TS7023", "a.ts(1,15) TS7022", "a.ts(1,20) TS2304", "a.ts(1,67) TS2559"],
  ],
  [
    "an arrow function whose pattern's default calls it",
    "const f1 = ({ q0 = f4(f1()) } = {}) => f1(1);",
    ["a.ts(1,13) TS7022", "a.ts(1,20) TS2304", "a.ts(1,7) TS7023"],
  ],
  [
    "a default that calls the function",
    "const f1 = (q0 = f4(f1())) => q0 ? q0 : f1(1);",
    ["a.ts(1,13) TS7022", "a.ts(1,18) TS2304", "a.ts(1,7) TS7023"],
  ],
  [
    "an array in a pattern's default",
    "const f0 = ({ q0 = [f0('s')] } = {}) => q0;",
    ["a.ts(1,13) TS7022", "a.ts(1,15) TS7022", "a.ts(1,7) TS7023"],
  ],
  [
    "an object in a pattern's default",
    "const f0 = ({ q0 = { z: f0({}) } } = {}) => [f0([1])];",
    ["a.ts(1,13) TS7022", "a.ts(1,7) TS7023"],
  ],
  [
    "a default that is a function",
    "declare function d8(x: any): string; const f0 = (q0 = () => f0(d8(f0({})))) => q0 || u0({});",
    ["a.ts(1,55) TS7024", "a.ts(1,64) TS2345", "a.ts(1,70) TS2345", "a.ts(1,86) TS2304"],
  ],
  [
    "a pattern's default that is generic and calls the next function",
    "declare function d7<T>(f: () => T): T; const f1 = ({ q0 = f2() } = {}) => q0; const f2 = ({ q0 = d7(f2(1)) } = {}) => q0;",
    ["a.ts(1,85) TS7023", "a.ts(1,91) TS7022", "a.ts(1,93) TS7022"],
  ],
  [
    "two functions whose defaults call the one that calls both",
    `function f4(a: number) { return a ? f1(a) : f3(a); }
function f1(a: number, q = f4(1), r = q) { return a ? q : r; }
function f3(a: number, q = f4(1), r = q) { return a ? q : r; }
`,
    ["a.ts(1,10) TS7023", "a.ts(2,10) TS7023", "a.ts(2,24) TS7022", "a.ts(3,10) TS7023", "a.ts(3,24) TS7022"],
  ],
  [
    "a method's patterns and a function's parameters",
    `declare function d7<T>(f: () => T): T; declare function d8<T>(f: (x: T) => T, y?: T): T;
class C0 { m({ q0 = o0.m(f1({ z: o0.m({}) })) } = {}, { q1 = u0(d8(f1(1) ?? 1)) } = {}) { return q0; } }
declare const o0: C0;
const f1 = (q0 = [d7(o0.m)], q1: any) => { return q0; };
`,
    [
      "a.ts(2,12) TS7023",
      "a.ts(2,16) TS7022",
      "a.ts(2,26) TS2554",
      "a.ts(2,55) TS7022",
      "a.ts(2,62) TS2304",
      "a.ts(2,68) TS2554",
      "a.ts(4,13) TS7022",
      "a.ts(4,7) TS7023",
    ],
  ],
  [
    "a class whose method is called by a pattern's default, and an argument that is an array",
    `class C0 { m(p0 = f1()) { return p1 ? p1 : f1([], { q: {} }, {}); } }
const f0 = () => new C0().m();
const t1 = { k: ([q0 = f0()], [], p2) => [] } satisfies Record<string, unknown>;
const f1 = t1.k;
`,
    [
      "a.ts(1,12) TS7023",
      "a.ts(1,19) TS2554",
      "a.ts(1,34) TS2304",
      "a.ts(1,39) TS2304",
      "a.ts(1,53) TS2353",
      "a.ts(2,7) TS7023",
      "a.ts(3,35) TS7006",
    ],
  ],
  [
    "a ring of files, loops and a pattern",
    {
      "b.ts": `import { f0, f1, f3 } from "./a";
export function f2(a: number) { switch (a) { case 0: return ({ x: 1 }); case 1: return f1(a); default: { let y = f1(a); do { y = f1(a--); } while (a > 0); return y; } } }
export function f4(a: number) { let x; for (let k = 0; k < a; k++) { x = x ? f2(k) : f3(k); if (x) break; } return x; }
f0();
`,
      "a.ts": `import { f4 } from "./b";
export const f0 = (a: number) => [1, 2, 3].reduce((p, q) => q > 1 ? f1(q) : p, 1);
export function f1(a: number, { q = f4(1), r = q } = {}) { return a ? q : r; }
export function f3(a: number) { return f4(1); }
export const z: never = f1(1);
`,
    },
    [
      "a.ts(3,17) TS7023",
      "a.ts(3,33) TS7022",
      "a.ts(4,17) TS7023",
      "a.ts(5,14) TS2322",
      "b.ts(2,17) TS7023",
      "b.ts(3,17) TS7023",
      "b.ts(4,1) TS2554",
    ],
  ],
  [
    "a ring of eight functions through defaults, callbacks, getters and methods",
    `export function f0(a: number) { return f1(a - 1); }
export const f1 = (a: number) => [1, 2, 3].reduce((p, q) => q > 1 ? f2(q) : p, "s");
export const o2 = { get g() { return f3(1); }, h: (b: number) => f3(b) };
export const f2 = (a: number) => a ? o2.g : o2.h(a);
export const f3 = (a: number, b = f4(a), c = b) => c;
export function f4(a: number) { return f5(a - 1); }
export const f5 = (a: number) => [1, 2, 3].reduce((p, q) => q > 1 ? f6(q) : p, "s");
export const o6 = { get g() { return f7(1); }, h: (b: number) => f7(b) };
export const f6 = (a: number) => a ? o6.g : o6.h(a);
export const f7 = (a: number, b = f0(a), c = b) => c;
`,
    [
      "a.ts(1,17) TS7023",
      "a.ts(10,14) TS7022",
      "a.ts(2,14) TS7023",
      "a.ts(2,51) TS7024",
      "a.ts(3,25) TS7023",
      "a.ts(4,14) TS7023",
      "a.ts(5,14) TS7023",
      "a.ts(5,31) TS7022",
      "a.ts(5,42) TS7022",
      "a.ts(6,17) TS7023",
      "a.ts(7,14) TS7023",
      "a.ts(7,51) TS7024",
      "a.ts(8,25) TS7023",
      "a.ts(9,14) TS7023",
    ],
  ],
  [
    "a default and a loop whose type isn't complete when the function is called",
    `declare function conv(x): string;
function f0(a = f0()) { let x; let y: string | number | boolean | undefined; while (1) { for (; 1; ) x = idpair(conv(a)); if (typeof y === 'number') f0(); } return x; }
const s0: symbol = f0();
`,
    ["a.ts(1,23) TS7006", "a.ts(2,10) TS7023", "a.ts(2,106) TS2304", "a.ts(2,13) TS7022"],
  ],
  [
    "a call that fails, with a function among its arguments",
    {
      "a.ts": `import { f2 } from "./c";
export const f8 = (p0 = f2()) => p0;
`,
      "c.ts": `import { f8 } from "./a";
export function f2([q1 = f8(1, p => p)] = []) { return q1; }
`,
    },
    [
      "a.ts(2,14) TS7022",
      "a.ts(2,14) TS7023",
      "a.ts(2,20) TS7022",
      "c.ts(2,17) TS7023",
      "c.ts(2,21) TS7022",
      "c.ts(2,32) TS2554",
      "c.ts(2,32) TS7006",
    ],
  ],
  [
    "an optional pattern",
    `export function f({ a }?) { return a; }
f();
export const n: number = f();
`,
    ["a.ts(1,19) TS2463", "a.ts(1,21) TS7031"],
  ],
  [
    "an optional pattern that has a default",
    `export function f({ a }? = {}) { return a; }
f();
`,
    ["a.ts(1,19) TS1015", "a.ts(1,21) TS2339"],
  ],
  [
    "an optional pattern without a body",
    `declare function f({ a }?): void;
f();
f({ a: 1 });
f(1, 2);
`,
    ["a.ts(1,22) TS7031", "a.ts(4,6) TS2554"],
  ],
  [
    "an optional array pattern",
    `export function f([a]?) { return a; }
f();
export const g: () => void = f;
`,
    ["a.ts(1,19) TS2463", "a.ts(1,20) TS7031"],
  ],
  [
    "an optional pattern of an arrow function",
    `export const f = ({ a }?) => a;
f();
export type P = Parameters<typeof f>;
export const p: P = [];
`,
    ["a.ts(1,19) TS2463", "a.ts(1,21) TS2339", "a.ts(1,21) TS7031"],
  ],
  [
    "an optional pattern beside a default in a cycle",
    `export class C { m({ a }?, b = g()) { return b; } }
export function g() { return new C().m(); }
new C().m();
`,
    ["a.ts(1,18) TS7023", "a.ts(1,20) TS2463", "a.ts(1,22) TS7031", "a.ts(1,28) TS7022", "a.ts(2,17) TS7023"],
  ],
  [
    "an optional pattern after a default",
    `export function f(x = 1, { a }?) { return a; }
f();
f(2);
f(2, 3, 4);
`,
    ["a.ts(1,26) TS2463", "a.ts(1,28) TS7031", "a.ts(4,9) TS2554"],
  ],
  [
    "an optional pattern of a constructor",
    `declare class K { constructor({ a }?); }
new K();
new K(1, 2);
export type Q = ConstructorParameters<typeof K>;
export const q: Q = [];
`,
    ["a.ts(1,33) TS7031", "a.ts(3,10) TS2554"],
  ],
  [
    "an optional pattern of a function in a cycle",
    `export function f(x: any, { a }?) { return g(); }
export function g() { return f(1); }
f(1);
f();
`,
    ["a.ts(1,17) TS7023", "a.ts(1,27) TS2463", "a.ts(1,29) TS7031", "a.ts(2,17) TS7023", "a.ts(4,1) TS2554"],
  ],
  [
    "a loop that assigns a call in the cycle of a conditional type",
    `function f7(a: number) { const x = f9(a); return a ? x : {}; }
const f10 = () => [1].map(q => f5(q));
type R9 = ReturnType<typeof f10>;
declare function f9(a: number): R9;
function f5(a: number) { let x; for (const q of [1]) { x = f7(q); } return x; }
`,
    [
      "a.ts(1,10) TS7023",
      "a.ts(1,32) TS7022",
      "a.ts(2,27) TS7024",
      "a.ts(2,7) TS7023",
      "a.ts(3,6) TS2456",
      "a.ts(4,33) TS2577",
      "a.ts(5,10) TS7023",
    ],
  ],
  [
    "a loop that reads what it assigns in the cycle of a conditional type",
    `function f7(a: number) { const x = f9(a); return a ? x : {}; }
const f10 = () => [1].map(q => f5(q));
type R9 = ReturnType<typeof f10>;
declare function f9(a: number): R9;
function f5(a: number) { let x; for (const q of [1]) { x = x ? f7(q) : 1; } return x; }
`,
    [
      "a.ts(1,10) TS7023",
      "a.ts(1,32) TS7022",
      "a.ts(2,27) TS7024",
      "a.ts(2,7) TS7023",
      "a.ts(3,6) TS2456",
      "a.ts(4,33) TS2577",
      "a.ts(5,10) TS7023",
    ],
  ],
  [
    "a loop after an initializer in the cycle of a conditional type",
    `function f7(a: number) { const x = f9(a); return a ? x : {}; }
const f10 = () => [1].map(q => f5(q));
type R9 = ReturnType<typeof f10>;
declare function f9(a: number): R9;
function f5(a: number) { let x = null; for (const q of [1]) { x = q > 1 ? f7(q) : x; } return x; }
`,
    [
      "a.ts(1,10) TS7023",
      "a.ts(1,32) TS7022",
      "a.ts(2,27) TS7024",
      "a.ts(2,7) TS7023",
      "a.ts(3,6) TS2456",
      "a.ts(4,33) TS2577",
      "a.ts(5,10) TS7023",
    ],
  ],
  [
    "a default that calls the loop in the cycle of a conditional type",
    `function f7(a: number) { const x = f9(a); return a ? x : {}; }
const f10 = () => [1].map(q => f5(q));
type R9 = ReturnType<typeof f10>;
declare function f9(a: number): R9;
function f5(a: number, b = f6(a)) { return b; }
function f6(a: number) { let x = null; for (const q of [1]) { x = q > 1 ? f7(q) : x; } return x; }
`,
    [
      "a.ts(1,10) TS7023",
      "a.ts(1,32) TS7022",
      "a.ts(2,27) TS7024",
      "a.ts(2,7) TS7023",
      "a.ts(3,6) TS2456",
      "a.ts(4,33) TS2577",
      "a.ts(5,10) TS7023",
      "a.ts(5,24) TS7022",
      "a.ts(6,10) TS7023",
    ],
  ],
  [
    "a pattern's default that calls the loop in the cycle of a conditional type",
    `function f7(a: number) { const x = f9(a); return a ? x : {}; }
const f10 = () => [1].map(q => f5(q));
type R9 = ReturnType<typeof f10>;
declare function f9(a: number): R9;
function f5(a: number, { q = f6(a) } = {}) { return q; }
function f6(a: number) { let x; for (const q of [1]) { x = f7(q); } return x; }
`,
    [
      "a.ts(1,10) TS7023",
      "a.ts(1,32) TS7022",
      "a.ts(2,27) TS7024",
      "a.ts(2,7) TS7023",
      "a.ts(3,6) TS2456",
      "a.ts(4,33) TS2577",
      "a.ts(5,10) TS7023",
      "a.ts(5,26) TS7022",
      "a.ts(6,10) TS7023",
    ],
  ],
  [
    "a while statement in the cycle of a conditional type",
    `function f7(a: number) { const x = f9(a); return a ? x : {}; }
const f10 = () => [1].map(q => f5(q));
type R9 = ReturnType<typeof f10>;
declare function f9(a: number): R9;
function f5(a: number) { let x; while (a-- > 0) x = f7(a); return x; }
`,
    [
      "a.ts(1,10) TS7023",
      "a.ts(1,32) TS7022",
      "a.ts(2,27) TS7024",
      "a.ts(2,7) TS7023",
      "a.ts(3,6) TS2456",
      "a.ts(4,33) TS2577",
      "a.ts(5,10) TS7023",
    ],
  ],
  [
    "a parameter's annotation in the cycle of a constructor call",
    {
      "m0.ts": `import type { n8 } from "./m2";
export function n1(x?: keyof typeof n8) 
`,
      "m2.ts": `import { n1 } from "./m0";
function n0() { return (x: typeof n7) => x; }
const n7 = n0[0]?.a ?? new n1();
export const n8 = { ...n7};
`,
    },
    [
      "m0.ts(2,17) TS2391",
      "m0.ts(2,17) TS7010",
      "m2.ts(2,25) TS2502",
      "m2.ts(3,12) TS7053",
      "m2.ts(3,24) TS7009",
      "m2.ts(3,7) TS7022",
    ],
  ],
  [
    "a parameter that a message prints",
    {
      "a.ts": `import { ap} from "./util";
const f1 = function (p0 = f17(), p1 = f26() as const, { q2 = f20, r2 = q2 } = {}) { return r2; };
function f17( p1 = () => f1( {})) { return [ p1]; }
const f20 = () => [];
const f26 = ap((p0 = f17) => []);
`,
      "util.ts": `export function ap<F extends (a: number) => unknown>(f: F): F {}
`,
    },
    ["a.ts(2,39) TS1355", "a.ts(2,57) TS7022", "a.ts(3,30) TS2740", "a.ts(5,17) TS2322", "util.ts(1,61) TS2355"],
  ],
  [
    "a call of an import after the cycle is found",
    {
      "ring.ts": `export declare function make<T>(h: (c: number) => T): { t: T };
export declare function client<A>(): {};
`,
      "app.ts": `import { api } from "./api";
import { make } from "./ring";
export const app = make(c => ({ v: c ? api : api.set() }));
`,
      "api.ts": `import { client } from "./ring";
import type { app } from "./app";
export const api = client<typeof app>();
`,
    },
    ["api.ts(3,14) TS7022", "app.ts(3,14) TS7022", "app.ts(3,25) TS7024"],
  ],
  [
    "`new` of an import after the cycle is found",
    {
      "ring.ts": `export declare function make<T>(h: (c: number) => T): { t: T };
export declare function client<A>(): {};
`,
      "app.ts": `import { api } from "./api";
import { make } from "./ring";
export const app = make(c => ({ v: api, w: new api.set() }));
`,
      "api.ts": `import { client } from "./ring";
import type { app } from "./app";
export const api = client<typeof app>();
`,
    },
    ["api.ts(3,14) TS7022", "app.ts(3,14) TS7022", "app.ts(3,25) TS7024"],
  ],
  [
    "a property of an import after the cycle is found",
    {
      "ring.ts": `export declare function make<T>(h: (c: number) => T): { t: T };
export declare function client<A>(): {};
`,
      "app.ts": `import { api } from "./api";
import { make } from "./ring";
export const app = make(c => ({ v: api, w: api.set }));
`,
      "api.ts": `import { client } from "./ring";
import type { app } from "./app";
export const api = client<typeof app>();
`,
    },
    ["api.ts(3,14) TS7022", "app.ts(3,14) TS7022", "app.ts(3,25) TS7024", "app.ts(3,48) TS2339"],
  ],
  [
    "an element and a call of an import after the cycle is found",
    {
      "ring.ts": `export declare function make<T>(h: (c: number) => T): { t: T };
export declare function client<A>(): {};
`,
      "app.ts": `import { api } from "./api";
import { make } from "./ring";
export const app = make(c => ({ v: api, w: api["set"], u: api.set(1) }));
`,
      "api.ts": `import { client } from "./ring";
import type { app } from "./app";
export const api = client<typeof app>();
`,
    },
    ["api.ts(3,14) TS7022", "app.ts(3,14) TS7022", "app.ts(3,25) TS7024", "app.ts(3,44) TS7053"],
  ],
  [
    "a call of an import in which the cycle is found",
    {
      "ring.ts": `export declare function make<T>(h: (c: number) => T): { t: T };
export declare function client<A>(): {};
`,
      "app.ts": `import { api } from "./api";
import { make } from "./ring";
export const app = make(c => { const q = api; return api.set(q); });
`,
      "api.ts": `import { client } from "./ring";
import type { app } from "./app";
export const api = client<typeof app>();
`,
    },
    ["api.ts(3,14) TS7022", "app.ts(3,14) TS7022", "app.ts(3,25) TS7024", "app.ts(3,58) TS2339"],
  ],
  [
    "an indexed access type after the cycle is found",
    {
      "lib.ts": `export interface Col<T> { _t: T; references(f: () => Col<any>): any }
export type Table<N, C extends Record<string, Col<any>>> = { [K in keyof C]: C[K] };
export type Row<T> = T extends Table<any, infer C> ? { any: C } : never;
export type Val<T> = { [K in keyof T]: T[K] extends Col<infer V> ? V : never };
export declare function table<N, C extends Record<string, Col<any>>>(n: N, c: C, x?: (t: Table<N, C>) => unknown): Table<N, C>;
export declare function pair<A, B>(a: A, b: (a: A) => B): [A, B];
export declare function obj<C>(c: C, x?: (t: C) => unknown): C;
export declare function json<T>(): Col<T>;
`,
      "c.ts": `import { json, pair, table, type Row } from "./lib";
import { n2 } from "./b";
export const n0 = table('n0', { x: json<typeof n2>() }, tt => []);
export const n1 = pair({ id: json<Row<typeof n0>[]>() }, p => json<{ q: (typeof n2)["js"] }>());
`,
      "b.ts": `import { json, pair, type Val } from "./lib";
import { n0, n1 } from "./c";
export const n2 = pair({ x: json<Val<typeof n1>>(), ref: json<{ q: typeof n1 }>(), js: json<number>().references(() => n0.id) }, p => json<typeof n2>());
`,
    },
    ["b.ts(3,130) TS7024", "b.ts(3,14) TS7022", "c.ts(3,14) TS7022", "c.ts(4,14) TS7022", "c.ts(4,58) TS7024"],
  ],
  [
    "a mapped type after the cycle is found",
    {
      "lib.ts": `export interface Col<T> { _t: T; references(f: () => Col<any>): any }
export type Table<N, C extends Record<string, Col<any>>> = { [K in keyof C]: C[K] };
export type Row<T> = T extends Table<any, infer C> ? { any: C } : never;
export type Val<T> = { [K in keyof T]: T[K] extends Col<infer V> ? V : never };
export declare function table<N, C extends Record<string, Col<any>>>(n: N, c: C, x?: (t: Table<N, C>) => unknown): Table<N, C>;
export declare function pair<A, B>(a: A, b: (a: A) => B): [A, B];
export declare function obj<C>(c: C, x?: (t: C) => unknown): C;
export declare function json<T>(): Col<T>;
`,
      "b.ts": `import { json, obj, pair, type Val } from "./lib";
import { n1 } from "./c";
export const n0 = pair({ ref: json<Val<(typeof n2)[keyof typeof n2]>>(), id: json<(typeof n0)["id"]>() }, p => n2);
export const n2 = obj({ id: json<typeof n1>(), x: json<{ q: (typeof n0)["id"] }>() }, tt => []);
`,
      "c.ts": `import { json, pair } from "./lib";
import { n0 } from "./b";
export const n1 = pair({ id: json<Readonly<(typeof n1)[keyof typeof n1]>>(), ref: json<number>().references(() => n1) }, p => n0);
`,
    },
    ["b.ts(3,14) TS7022", "b.ts(4,14) TS7022", "c.ts(3,14) TS7022"],
  ],
  [
    "an argument that the cycle is found in",
    {
      "lib.ts": `export interface Col<T> { _t: T; references(f: () => Col<any>): any; }
export declare function table<C>(c: C, x?: (t: C) => unknown): C;
export declare function wrap<C>(f: () => C): { w: C };
export declare function int(): Col<number>;
export declare function json<T>(): Col<T>;
`,
      "a.ts": `import { table, wrap, int, json } from "./lib";
export const n0 = wrap(() => ({ js: int().references(n1.id) }));
export const n1 = table({ x: n0, id: int() });
`,
    },
    ["a.ts(2,14) TS7022", "a.ts(2,24) TS7024", "a.ts(3,14) TS7022"],
  ],
  [
    "an argument that the cycle of a type query is found in",
    {
      "lib.ts": `export interface Col<T> { _t: T; references(f: () => Col<any>): any; }
export declare function table<C>(c: C, x?: (t: C) => unknown): C;
export declare function wrap<C>(f: () => C): { w: C };
export declare function int(): Col<number>;
export declare function json<T>(): Col<T>;
`,
      "a.ts": `import { table, wrap, int, json } from "./lib";
export const n0 = wrap(() => ({ js: int().references(n1.id) }));
export const n1 = table({ x: json<(typeof n1)["id"]>(), id: int() }, t => t);
`,
    },
    ["a.ts(3,14) TS7022"],
  ],
  [
    "an argument of the initializer that the cycle is found in",
    {
      "lib.ts": `export interface Col<T> { _t: T; references(f: () => Col<any>): any; }
export declare function table<C>(c: C, x?: (t: C) => unknown): C;
export declare function wrap<C>(f: () => C): { w: C };
export declare function int(): Col<number>;
export declare function json<T>(): Col<T>;
`,
      "a.ts": `import { table, wrap, int, json } from "./lib";
export const n0 = int().references(n1.id);
export const n1 = table({ x: json<(typeof n1)["id"]>(), id: int() }, t => t);
`,
    },
    ["a.ts(2,36) TS2448", "a.ts(2,36) TS2454", "a.ts(3,14) TS7022"],
  ],
  [
    "slices of a store that call each other",
    {
      "store.ts": `import { one } from "./one";
import { two } from "./two";
export interface Store extends ReturnType<typeof one>, ReturnType<typeof two> {}
export type Get = () => Store;
export declare const store: Store;
`,
      "one.ts": `import type { Get } from "./store";
export const one = (get: Get) => ({
  find(n: number) { return { id: n, v: get().list(n).id }; },
  make: (n: number) => { const c = get().find(n); if (!c) throw 1; return get().team(n); },
});
`,
      "two.ts": `import type { Get } from "./store";
export const two = (get: Get) => ({
  item: (n: number) => { return { id: 1, v: get().find(n).id, ...get().make(n) }; },
  list(n: number) { return { id: n, v: get().item(1).id }; },
  team(n: number) { const c = get().item(1); if (!c) throw 1; return { id: 1, v: [c].map(x => x.id) }; },
});
`,
      "main.ts": `import { store } from "./store";
export const k0 = store.list(1).nope;
export const k1 = store.find(1).nope;
export const k2 = store.team(1).nope;
`,
    },
    [
      "one.ts(3,3) TS7023",
      "one.ts(4,3) TS7023",
      "two.ts(3,3) TS7023",
      "two.ts(4,3) TS7023",
      "two.ts(5,27) TS7022",
      "two.ts(5,3) TS7023",
    ],
  ],
  [
    "slices of a store that call each other and return arrays",
    {
      "store.ts": `import { one } from "./one";
import { two } from "./two";
export interface Store extends ReturnType<typeof one>, ReturnType<typeof two> {}
export type Get = () => Store;
export declare const store: Store;
`,
      "one.ts": `import type { Get } from "./store";
export const one = (get: Get) => ({
  find(n: number) { return [get().list(n).id]; },
  make: (n: number) => { const c = get().find(n); if (!c) throw 1; return get().team(n); },
});
`,
      "two.ts": `import type { Get } from "./store";
export const two = (get: Get) => ({
  item: (n: number) => { return { id: 1, v: get().find(n)[0], ...get().make(n) }; },
  list(n: number) { return { id: n, v: get().item(1).id }; },
  team(n: number) { const c = get().item(1); if (!c) throw 1; return { id: 1, v: [c].map(x => x.id) }; },
});
`,
      "main.ts": `import { store } from "./store";
export const k0 = store.list(1).nope;
export const k1 = store.find(1).nope;
export const k2 = store.team(1).nope;
`,
    },
    [
      "one.ts(3,3) TS7023",
      "one.ts(4,3) TS7023",
      "two.ts(3,3) TS7023",
      "two.ts(4,3) TS7023",
      "two.ts(5,27) TS7022",
      "two.ts(5,3) TS7023",
    ],
  ],
  [
    "what widens to any in a callback of a call in a cycle",
    {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, strict: false, noImplicitAny: true },
      }),
      "a.ts": `declare function query<R>(load: (a: number) => R): { r: R };
declare function create<D>(f: (b: typeof query) => D): D;
const api = create(b => ({
  list: b((a: number) => api.get.r),
  get: b((a: number) => ({ v: null })),
}));
export {};
`,
    },
    ["a.ts(3,20) TS7024", "a.ts(3,7) TS7022", "a.ts(4,11) TS7024", "a.ts(5,28) TS7018"],
  ],
  [
    "a method with a loop in what a callback returns",
    `declare const rows: number[];
declare function extend<T extends Record<string, (...args: any[]) => any>>(create: () => T): T;
export const db = extend(() => ({
  async find() {
    let found = null;
    while (rows.length) {
      found = await db.get(1);
    }
    return { found };
  },
  async get(id: number) {
    return id;
  },
}));
export const found: Promise<{ found: number | null }> = db.find();
`,
    [],
  ],
  [
    "a method that calls itself in a loop, in what a callback returns",
    `declare const rows: number[];
declare function extend<T extends Record<string, (...args: any[]) => any>>(create: () => T): T;
export const db = extend(() => ({
  async find() {
    let found = null;
    while (rows.length) {
      found = await db.find();
    }
    return { found };
  },
}));
`,
    ["a.ts(4,9) TS7023"],
  ],
];

test.concurrent.each(programs.flatMap(program => [1, 8].map(threads => [...program, threads] as const)))(
  "%s",
  async (_title, program, errors, threads) => {
    const files = typeof program === "string" ? { "a.ts": program } : program;
    expect(await check(files, threads)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  },
);

// One check of an argument gets one type for each of its members, whatever the cycle assigns meanwhile.
const invoked = [
  "steps.invoke({ f: second }).id",
  "steps.invoke({ ...{ f: second } }).id",
  "steps.nested({ a: { f: second } }).id",
  "steps.list([{ f: second }]).id",
  "new Invocation({ f: second }).result.id",
  "steps.box({ f: second }).value.f.result.id",
  "steps.call(() => ({ f: second })).f.result.id",
];
test.concurrent.each(invoked.flatMap(value => [1, 8].map(threads => [value, threads] as const)))(
  "%s in a cycle at %d threads",
  async (value, threads) => {
    const files = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, noImplicitAny: false },
      }),
      "lib.ts": `export interface Fn<R> { result: R }
type Result<F> = F extends Fn<infer R> ? R : never;
export interface Steps {
  invoke<F extends Fn<any>>(options: { f: F }): Result<F>;
  nested<F extends Fn<any>>(options: { a: { f: F } }): Result<F>;
  list<F extends Fn<any>>(options: { f: F }[]): Result<F>;
  box<T>(value: T): { value: T };
  call<T>(callback: () => T): T;
}
export declare class Invocation<F extends Fn<any>> { constructor(options: { f: F }); result: Result<F> }
export declare function make<R>(handler: (steps: Steps) => R): Fn<R>;
`,
      "a.ts": `import { Invocation, make } from "./lib";
export const first = make(steps => ({ id: 1, value: ${value} }));
export const second = make(steps => ({ id: 2, value: second.result }));
`,
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  },
);

test.concurrent.each([1, 8])(
  "a property that a type in a cycle lacks is reported once at %d threads",
  async threads => {
    const files = {
      "tsconfig.json": JSON.stringify({
        compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, noImplicitAny: false },
      }),
      "client.ts": `export declare class Client {
  $extends<M extends Record<string, Record<string, any>>>(x: { model: M }): { [K in keyof M]: M };
}
`,
      "db.ts": `import { Client } from "./client";
import { users } from "./users";
export const db = new Client().$extends({ model: { users } });
`,
      "users.ts": `import { db } from "./db";
export const users = {
  async first() {
    const { row } = db.missing();
    return row;
  },
};
`,
    };
    expect(await check(files, threads)).toEqual({ errors: ["users.ts(4,24) TS2339"], exitCode: 1 });
  },
);

test.concurrent.each([1, 8])("a method that returns null in a callback, at %d threads", async threads => {
  const files = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { ...JSON.parse(tsconfig).compilerOptions, strict: false, noImplicitAny: true },
    }),
    "a.ts": `type Methods = Record<string, (...args: any[]) => any>;
type Model<M> = { model: { user: M } };
declare function extend<M extends Methods>(extension: Model<M> | ((client: number) => Model<M>)): M;
export const db = extend(client => ({
  model: {
    user: {
      first() { return { id: 2 }; },
      second() {
        const user = db.first();
        return { name: null, id: user.id };
      },
    },
  },
}));
`,
  };
  expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
});

// Each file enters the cycle elsewhere, so only the first one in order may keep what it finds.
test.concurrent.each([1, 2, 8])("a cycle through two files at %d threads", async threads => {
  const files = {
    "a.ts": `import { f13 } from "./b";
export function f2(q1 = f2(), r1 = q1 = {}) { return f13; }
export const f10 = (p1: () => unknown = () => f13) => 1;
`,
    "b.ts": `import { f10 } from "./a";
export class D13 { constructor(p0 = f10() ?? "s") {} }
export const f13 = (...a: ConstructorParameters<typeof D13>) => new D13(...a);
`,
  };
  const errors = ["a.ts(3,14) TS7022", "b.ts(2,32) TS7022", "b.ts(3,14) TS7022"];
  for (let i = 0; i < 3; i++) expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
});

// Without a body nothing checks the default, so its errors are found where the type of the parameter is requested.
const bodiless: [string, string, string[]][] = [
  [
    "a function that is assigned",
    `declare function f(a = nope): void;
let g: (x: number) => void = f;
`,
    ["a.ts(1,20) TS2371", "a.ts(1,24) TS2304"],
  ],
  [
    "a function that is called",
    `declare function f(a = nope): void;
f(1);
`,
    ["a.ts(1,20) TS2371", "a.ts(1,24) TS2304"],
  ],
  [
    "a later parameter",
    `declare function f(a: number, b = nope): void;
let g: (x: number, y: number) => void = f;
`,
    ["a.ts(1,31) TS2371", "a.ts(1,35) TS2304"],
  ],
  [
    "overloads",
    `declare function f(a = nope): void;
declare function f(a: string, b = nope2): void;
let g: (x: number) => void = f;
`,
    ["a.ts(1,20) TS2371", "a.ts(1,24) TS2304", "a.ts(2,31) TS2371"],
  ],
  [
    "the overloads of a function that has a body",
    `function f(a = nope): void;
function f(a?: any, b = nope2): void {}
let g: (x: number) => void = f;
`,
    ["a.ts(1,12) TS2371", "a.ts(1,16) TS2304", "a.ts(2,25) TS2304"],
  ],
  [
    "a method of an ambient class",
    `declare class C { m(a = nope): void; }
let g: (x: number) => void = new C().m;
`,
    ["a.ts(1,21) TS2371", "a.ts(1,25) TS2304"],
  ],
  [
    "a constructor of an ambient class",
    `declare class C { constructor(a = nope); }
let g: new (x: number) => C = C;
`,
    ["a.ts(1,31) TS2371", "a.ts(1,35) TS2304"],
  ],
  [
    "an abstract method",
    `abstract class C { abstract m(a = nope): void; }
let g: (x: number) => void = (null! as C).m;
`,
    ["a.ts(1,31) TS2371", "a.ts(1,35) TS2304"],
  ],
  [
    "the signatures of an interface",
    `interface I { m(a = nope): void; (b = nope2): void; new (c = nope3): I }
declare const i: I;
let g: (x: number) => void = i;
i.m(1);
new i(2);
`,
    [
      "a.ts(1,17) TS2371",
      "a.ts(1,21) TS2304",
      "a.ts(1,35) TS2371",
      "a.ts(1,39) TS2304",
      "a.ts(1,58) TS2371",
      "a.ts(1,62) TS2304",
    ],
  ],
  [
    "the signatures of a type literal",
    `type T = { m(a = nope): void; k: (b = nope2) => void };
declare const t: T;
let g: (x: number) => void = t.m;
g = t.k;
`,
    ["a.ts(1,14) TS2371", "a.ts(1,18) TS2304", "a.ts(1,35) TS2371", "a.ts(1,39) TS2304"],
  ],
  [
    "a function of a namespace",
    `declare namespace N { function f(a = (1).nope): void; }
let g: (x: number) => void = N.f;
`,
    ["a.ts(1,34) TS2371", "a.ts(1,42) TS2339"],
  ],
];

test.concurrent.each(bodiless.flatMap(program => [1, 2, 8, 64].map(threads => [...program, threads] as const)))(
  "a wrong default without a body: %s",
  async (_title, program, errors, threads) => {
    expect(await check({ "a.ts": program }, threads)).toEqual({ errors, exitCode: 1 });
  },
);
