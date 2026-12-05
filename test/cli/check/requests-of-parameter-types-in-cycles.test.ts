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
];

test.concurrent.each(programs.flatMap(program => [1, 8].map(threads => [...program, threads] as const)))(
  "%s",
  async (_title, program, errors, threads) => {
    const files = typeof program === "string" ? { "a.ts": program } : program;
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  },
);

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
