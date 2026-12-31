import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-tuple-intersections", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("with a string, and another label", async () => {
    const files = {
      "a.ts": `declare const a: "s" & [1];
export const b: "s" & [x: 1] = a;
export const c: [x: 1] & "s" = a;
export const d: "s" & [1] = a.sort();
export const e: 1 = a.sort();
`,
    };
    const errors = ["a.ts:5:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("with other primitives", async () => {
    const files = {
      "a.ts": `declare const unique: unique symbol;
declare const a: 0 & [1];
export const a1: 0 & [x: 1] = a;
declare const b: 1n & [1];
export const b1: 1n & [x: 1] = b;
declare const c: true & [1];
export const c1: true & [x: 1] = c;
declare const d: typeof unique & [1];
export const d1: typeof unique & [x: 1] = d;
declare const e: number & readonly [1, 2?];
export const e1: number & readonly [x: 1, y?: 2] = e;
declare const f: 0 & [2];
export const f1: 0 & [x: 1] = f;
`,
    };
    const errors = ["a.ts:13:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("with a template or a string mapping", async () => {
    const files = {
      "a.ts": `type Split<S extends string> = S extends \`\${infer A}.\${infer B}\` ? [A, ...Split<B>] : [S];
type Inferred = [\`p-\${{} & string}.z\` & Split<"m.n.o">] extends [infer Q] ? Q : never;
export const a: Inferred = null! as \`p-\${{} & string}.z\` & Split<"m.n.o">;
declare const b: Uppercase<string> & [1, 2];
export const c: Uppercase<string> & [x: 1, y: 2] = b;
declare const d: \`p-\${string}\` & [1];
export const e = d as { z: 1 } & \`p-\${string}\` & [x: 1];
`,
    };
    const errors = [] as string[];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });

  test("with an interface that has a method of type `this`", async () => {
    const files = {
      "a.ts": `interface Self { self(): this }
declare const a: 0 & Self & [1];
export const b: 0 & Self & [x: 1] = a;
export const c: 0 & Self & [1] = a.copyWithin(0, 1);
export const d: 0 & Self & [1] = a.self();
export const e: 1 = a.fill(1);
`,
    };
    const errors = ["a.ts:6:14 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("with a type parameter", async () => {
    const files = {
      "a.ts": `export function f<T extends 0 & [1]>(x: T) { const y: 0 & [x: 1] = x; const z: T = x.sort(); return y; }
export function g<T extends 0>(x: T & [1]) { const y: T & [x: 1] = x; const z: T & [1] = x.sort(); return y; }
export function h<T>(x: T & 0 & [1]) { const y: T & 0 & [x: 1] = x; const z: 1 = x.sort(); return y; }
`,
    };
    const errors = ["a.ts:3:75 TS2322"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
