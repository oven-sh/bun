import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-mapped-keys", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("the keys of a mapped type are those of the tuple that spreads it", async () => {
    const files = {
      "a.ts": `export type A = [...[{ [P in keyof A]: 1 }]];
export const a = null! as A;
export const b: string = a[0].length;
`,
      "b.ts": `export type A = [...[{ [P in keyof B]: 1 }]];
export type B = [A];
export const a = null! as B;
export const b: string = a[0][0].length;
`,
      "c.ts": `export type A = [...a: [{ [P in keyof A]: 1 }], ...string[]];
export type B = readonly [1, ...[...[{ [P in keyof B]: 1 }]]];
export type C<T> = [...[{ [P in keyof C<T>]: T }]];
export const c = null! as C<string>;
export const d: number = c[0][0];
`,
    };
    const errors = ["a.ts:3:14 TS2322", "b.ts:4:14 TS2322", "c.ts:5:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("the keys of a mapped type are those of a tuple that the mapped type around it maps", async () => {
    const files = {
      "a.ts": `export type T<A> = { [P in keyof A]: { [Q in keyof T<[1]>]: 1 } };
export const t = null! as T<[2, 3]>;
export const a: string = t[0].length;
`,
      "b.ts": `export type T<A> = { [P in keyof A]: [{ [Q in keyof T<string[]>]: 1 }] };
export const t = null! as T<{ a: 1 }>;
export const a: string = t.a[0].length;
`,
    };
    const errors = ["a.ts:3:14 TS2322", "b.ts:3:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("keys that are circular", async () => {
    const files = {
      "a.ts": `export type A = [...[{ [P in keyof A]: 1 }, A]];
`,
      "b.ts": `export type A = [...[A], ...[{ [P in keyof A]: 1 }]];
`,
      "c.ts": `export type T<A> = { [P in keyof A]: { [Q in keyof T<[1]>]: P } };
`,
      "d.ts": `export type A = [{ [P in keyof A]: 1 }];
`,
    };
    const errors = [
      "a.ts:1:13 TS2456",
      "b.ts:1:13 TS2456",
      "b.ts:1:38 TS2313",
      "c.ts:1:46 TS2313",
      "d.ts:1:17 TS4110",
      "d.ts:1:26 TS2313",
    ];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a mapped type whose key is the mapped type", async () => {
    const files = {
      "a.ts": `export type A = [...[{ [P in A[0]]: 1 }]];
`,
      "b.ts": `export type A = [...[{ [P in A[0] | "x"]: 1 }]];
`,
    };
    const errors = ["a.ts:1:30 TS2322", "b.ts:1:30 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("the keys and the properties of a mapped type are asked for once for each key", async () => {
    const files = {
      "a.ts": `declare const tag: unique symbol;
type Nullable<T> = { [K in keyof T]: null extends T[K] ? K : never }[keyof T];
type Present<T> = { [K in keyof T as K extends Nullable<T> ? never : K]: T[K] };
type Absent<T> = { [K in keyof T]: K extends keyof Present<T> ? never : K }[keyof T];
interface A { a: null; b: 1; c: 1 | null; d: 1; [tag]: null; e: null; [index: number]: null }
interface B { a: 1; b: null; c: 1; d: 1 | null; [tag]: 1; e: 1; [index: number]: 1 }
export const a: Absent<A>[] = ["a", "c", "e", tag, 0, "b", "d"];
export const b: Absent<B>[] = ["b", "d", "a", "e", tag, 0];
`,
    };
    const errors = [
      "a.ts:7:55 TS2322",
      "a.ts:7:60 TS2322",
      "a.ts:8:42 TS2322",
      "a.ts:8:47 TS2322",
      "a.ts:8:52 TS2322",
      "a.ts:8:57 TS2322",
    ];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
