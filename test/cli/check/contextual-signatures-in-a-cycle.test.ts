import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// TypeScript reports nothing but what `@ts-ignore` hides.
const files = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", moduleResolution: "bundler" },
  }),
  "a.ts": `
import { ap, ap2 } from "./util";
import { f21, f23, f3, f32, f5 } from "./b";
// @ts-ignore
export const f4 = ([q0 = f7([1, "a"])] = [], { q1: any = f5({ q: { q: (() => 1) } }), r1 = q1 } = {}) => ({ v: q1 });
// @ts-ignore
export const f26 = ap(({ q0, r0: { s0 = f28({ q: { q: [1, "a"] } }, [1, "a"]) } = {} } = {}) => f29());
// @ts-ignore
export const f28 = (p0: any, p1 = f31({}) ?? { x: 1 }, p2 = f31(null, () => 1, () => q) ?? 1) => [p2, p0];
`,
  "b.ts": `
import { f26, f28, f4 } from "./a";
import { f11, f12, f17, f18, f29, f30, f7, f8 } from "./c";
// @ts-ignore
export const t3 = { k: (p0 = f4({ q: "s" }, { q: (() => 1) }) ?? [1, "a"], p1: { x: number }) => p0 ? p0 : f4([1, "a"], () => "s") } satisfies Record<string, unknown>;
export const f3 = t3.k;
// @ts-ignore
export function f5(p0 = f8(f7((() => 1), f8((() => 1))), "s") ?? 1) { return p0 ? p0 : f8("s"); }
// @ts-ignore
export const t9 = { k: (p0 = [f11({ q: null }, ({ q }) => 1)], { q1 = f12({ q: 2, r: "t" }) }, [q2 = f12()] = []) => [q2, q2] } satisfies Record<string, unknown>;
export const f9 = t9.k;
// @ts-ignore
export function f15({ q0: any = f17({ q: 2, r: "t" }), r0 = q0 } = {}, p1 = (a: any) => a, ...p2) { return f18(); }
// @ts-ignore
export const t21 = { k: (p0 = [f23(undefined, ({ q }) => 1, { q: 1 })], p1?: number) => p0 ? p0 : f23(f23(null), { q: p => p }, {}) } satisfies Record<string, unknown>;
export const f21 = t21.k;
// @ts-ignore
export const f23 = ap((p0 = f26((p) => 1, { x: 1 }, { q: f26((() => 1), { q: 2, r: "t" }) }), [q1 = f25()] = []) => f25({ q: p => p }));
export const f32 = function () { return 1; };
`,
  "c.ts": `
import { f21, f32, f9 } from "./b";
// @ts-ignore
export const f7 = (p0 = f10({ q: (p: any, q: any) => 1 }, { q: 2, r: "t" }, f9(f8(true, undefined))) ?? 1, p1 = [f8()]) => p1 ? p1 : f9();
// @ts-ignore
export function f8() { return 1 ? 1 : f11({ q: ([p]) => "s" }, undefined, []); }
// @ts-ignore
export class C11 { m(p0 = 1, p1 = f13(1, [])) { return { v: p0 }; } }
export const f11 = (...a: any[]) => new C11().m(a[0]);
export function f12() { return [1, 1]; }
// @ts-ignore
export class C17 { m(p0 = (a: any) => a) { return p0 ? p0 : f20({ q: { q: {} } }); } }
export const f17 = (...a: any[]) => new C17().m(a[0]);
// @ts-ignore
export const f18 = function ({ q0 = f19((p, q) => q), r0 = q0 } = {}, p1 = f20(f20({ q: "s" }), ({ q }) => "s") as const, { q2, r2: { s2 = f21(undefined, undefined, f19()) } = {} } = {}) { return f20({ q: f21() }, 1); };
// @ts-ignore
export function f29(p0 = (a: any) => a, p1 = [f32((p: any) => "s", (p = 1) => q, (p = 1) => 1)]) { return [p1, p1] as any; }
// @ts-ignore
export const f30 = ap((p0 = f31(undefined, {}, []) ?? [], p1: any) => [p0, p0]);
`,
  "util.ts": `
export function ap<F extends (a: number, b: string, c?: boolean) => unknown>(f: F): F { return f; }
export function ap2<A, B>(f: (a: A, b?: B) => unknown): [A, B] { return null!; }
`,
};

// Which file is checked first depends on the threads. In some orders, functions of b.ts are each other's contextual signatures.
test.each([1, 8])("functions that are each other's contextual signatures, %d threads", async threads => {
  using dir = tempDir("check-contextual-signatures-in-a-cycle", files);
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const runs = Array.from({ length: 4 }, () => run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }));
  const results = (await Promise.all(runs)).map(({ stdout, stderr, exitCode }) => ({
    isTold: (stdout + stderr).includes("ran out of stack"),
    exitCode,
  }));
  expect(results).toEqual(results.map(() => ({ isTold: false, exitCode: 0 })));
});
