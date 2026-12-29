import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-required-arrays", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("`Required` of an array resolves the members of its elements", async () => {
    const files = {
      "a.ts": `export type A = Required<{ [P in keyof string[]]: A }[]>;
export type B = Required<[...string[], { [P in number]: B }]>;
export type C = Required<[...string[], { a: C }]>;
export type D = Required<[string, { [P in number]: D }]>;
export type E = Partial<{ [P in number]: E }[]>;
`,
    };
    const errors = ["a.ts:1:13 TS2456", "a.ts:2:13 TS2456"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("`Required` of an array takes `undefined` from its elements", async () => {
    const files = {
      "a.ts": `export const a: Required<(string | undefined | void | null)[]> = [null, "", undefined];
export const b: Required<[...(1 | undefined)[], 2 | undefined]> = [1, undefined, 2];
export function f<T>(x: Required<(T | undefined)[]>): T[] { return x; }
export const c: Required<unknown[]> = [undefined], d: Required<[undefined?]> = [undefined];
`,
    };
    const errors = ["a.ts:1:77 TS2322", "a.ts:2:14 TS2322", "a.ts:4:81 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
