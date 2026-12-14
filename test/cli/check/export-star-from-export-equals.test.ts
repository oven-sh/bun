import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number, options: object = {}) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [], ...options };
  using dir = tempDir("check-star-of-export-equals", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("of a name", async () => {
    const files = {
      "p.d.ts": `declare const d: { a: number };
export = d;
`,
      "q.d.ts": `export * from "./p";
export declare const z: 1;
`,
      "a.ts": `import * as n from "./q";
export const a: keyof typeof n = "d";
export const b: keyof typeof n = "export=";
export const c: { a: number } = n["export="];
export const d = n.d;
export const e: typeof n = { z: 1 };
export const f: typeof n = { z: 1, "export=": c };
`,
    };
    const errors = ["a.ts:3:14 TS2322", "a.ts:5:20 TS2339", "a.ts:6:14 TS2741"];
    expect(await check(files, threads, { skipLibCheck: true })).toEqual({ errors, exitCode: 1 });
  });

  test("through import()", async () => {
    const files = {
      "p.d.ts": `declare function d(x: number): string;
declare namespace d { export interface I { q: 1 } }
export = d;
`,
      "q.d.ts": `export * from "./p";
export declare const z: 1;
`,
      "a.ts": `export const a = import("./q").then(x => x["export="](1));
export const b: Promise<number> = a;
`,
    };
    const errors = ["a.ts:2:14 TS2322"];
    expect(await check(files, threads, { skipLibCheck: true })).toEqual({ errors, exitCode: 1 });
  });

  test("of a property, through two modules", async () => {
    const files = {
      "p.d.ts": `declare namespace s { const d: { a: number } }
export = s.d;
`,
      "q.d.ts": `export * from "./p";
`,
      "r.d.ts": `export * from "./q";
export declare const z: 1;
`,
      "a.ts": `import * as n from "./r";
export const a: keyof typeof n = "export=";
export const b: keyof typeof n = "d";
export const c: { a: string } = n["export="];
`,
    };
    const errors = ["a.ts:3:14 TS2322", "a.ts:4:14 TS2322"];
    expect(await check(files, threads, { skipLibCheck: true })).toEqual({ errors, exitCode: 1 });
  });

  test("in ambient modules, checked", async () => {
    const files = {
      "m.d.ts": `declare module "p" { class d { b: 1; static s: 2 } namespace d { const t: 3 } export = d; }
declare module "q" { export * from "p"; export const z: 1; }
`,
      "a.ts": `import * as n from "q";
export const a: keyof typeof n = "d";
export const b: 3 = n["export="].t;
export const c: 1 = new n["export="]().s;
`,
    };
    const errors = ["a.ts:4:40 TS2576", "m.d.ts:2:36 TS2498"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("of `module.exports`", async () => {
    const files = {
      "p.js": `const d = { a: 1 };
module.exports = d;
`,
      "q.js": `export * from "./p";
export const z = 1;
`,
      "a.ts": `import * as n from "./q";
export const a: keyof typeof n = "export=";
export const b: keyof typeof n = "d";
export const c: string = n["export="].a;
`,
    };
    const errors = ["a.ts:3:14 TS2322", "a.ts:4:14 TS2322"];
    expect(await check(files, threads, { allowJs: true })).toEqual({ errors, exitCode: 1 });
  });

  test("of a type", async () => {
    const files = {
      "p.d.ts": `interface d { a: number }
export = d;
`,
      "q.d.ts": `export * from "./p";
export declare const z: 1;
`,
      "a.ts": `import * as n from "./q";
export const a: keyof typeof n = "d";
export const b: keyof typeof n = "z";
`,
    };
    const errors = ["a.ts:2:14 TS2322"];
    expect(await check(files, threads, { skipLibCheck: true })).toEqual({ errors, exitCode: 1 });
  });

  test("in source files", async () => {
    const files = {
      "p.ts": `const d = { a: 1 };
export = d;
`,
      "q.ts": `export * from "./p";
export const z = 1;
`,
      "a.ts": `import * as n from "./q";
export const a: keyof typeof n = "d";
export const b: string = n["export="].a;
`,
    };
    const errors = ["a.ts:3:14 TS2322", "q.ts:1:15 TS2498"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });
});
