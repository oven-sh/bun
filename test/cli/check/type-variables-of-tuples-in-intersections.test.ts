import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-tuple-constraints", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("a value of the constraint isn't a value of the type variable", async () => {
    const files = {
      "a.ts": `export function a<T extends [1, "a"]>(x: [1, "a"] & ("a" | "b"), y: T & ("a" | "b")) { y = x; }
export function b<T extends [1, 1]>(x: [1, 1] & ("a" | "b"), y: T & ("a" | "b")) { y = x; }
export function c<T extends [1, "a"]>(x: [1, "a"] & "a", y: T & ("a" | "b")) { y = x; }
export function d<T extends [1, "a"]>(x: [1, "a"] & ("a" | "b")): T & ("a" | "b") { return x; }
interface I { p: 1; q: 2 }
export function e<T extends [1, "a"]>(x: [1, "a"] & keyof I, y: T & keyof I) { y = x; }
declare function g<T extends [1, "a"]>(y: T & ("a" | "b")): void;
export function f<T extends [1, "a"]>(x: [1, "a"] & ("a" | "b")) { g<T>(x); }
`,
    };
    const errors = [
      "a.ts:1:88 TS2322",
      "a.ts:2:84 TS2322",
      "a.ts:3:80 TS2322",
      "a.ts:4:85 TS2322",
      "a.ts:6:80 TS2322",
      "a.ts:8:73 TS2345",
    ];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a readonly tuple has no method that returns `this`", async () => {
    const files = {
      "a.ts": `export function a<T extends readonly [1, 2]>(x: readonly [1, 2] & ("a" | "b"), y: T & ("a" | "b")) { y = x; }
export function b<T extends [1]>(x: [1] & (0 | 1), y: T & (0 | 1)) { y = x; }
`,
    };
    const errors = ["a.ts:2:70 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("the constraint is an intersection with a tuple", async () => {
    const files = {
      "a.ts": `export function a<T extends [1] & { q: 1 }>(x: [1] & ("a" | "b") & { q: 1 }, y: ("a" | "b") & T) { y = x; }
export function b<T extends [1] & (() => 1)>(x: [1] & ("a" | "b") & (() => 1), y: ("a" | "b") & T) { y = x; }
export function c<T extends [] & (() => 1), U extends [] & (() => 1)>(x: T & ("a" | "b"), y: U & ("a" | "b")) { x = y; }
declare function g<T extends [0 | 1] & { sort(): 5 }>(y: T & ("a" | "b")): void;
export function d<T extends [0 | 1] & { sort(): 5 }>(x: [0 | 1] & ("a" | "b") & { sort(): 5 }) { g<T>(x); }
export function e<T extends readonly [1] & { q: 1 }>(x: readonly [1] & ("a" | "b") & { q: 1 }, y: ("a" | "b") & T) { y = x; }
export function f<T extends ["a"] & { 0: 1 }>(x: T & ("a" | "b")) { return x.length; }
`,
    };
    const errors = [
      "a.ts:1:100 TS2322",
      "a.ts:2:102 TS2322",
      "a.ts:3:113 TS2322",
      "a.ts:5:103 TS2345",
      "a.ts:7:78 TS2339",
    ];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("`this` in the members is the type variable", async () => {
    const files = {
      "a.ts": `class K<T extends [1]> { x!: T & "s"; m(): this { const y: T = this.x.sort(); const z: 1 = this.x.sort(); return this; } }
`,
    };
    const errors = ["a.ts:1:85 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
