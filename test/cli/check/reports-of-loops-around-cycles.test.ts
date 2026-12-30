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

// A loop resolves a call again from each type that a name has on the way, and stores none of those signatures. A callback
// still keeps the return type of the first look at it, where its contextual check is final at once: TypeScript assigns
// `signature.resolvedReturnType` there. TypeScript 7.1 accepts each program but the one with the wrong literal.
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

test.concurrent.each(Object.entries(inLoopsThatAssignTheirArgument))(
  "what a loop leaves of a call that it resolves more than once: %s",
  async (_, [program, errors]) => {
    expect(await check(program)).toEqual({ errors, exitCode: errors.length ? 1 : 0 });
  },
);
