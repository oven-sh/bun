import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>) {
  const compilerOptions = {
    strict: true,
    declaration: true,
    emitDeclarationOnly: true,
    outDir: "out",
    target: "esnext",
    module: "preserve",
    types: [],
  };
  using dir = tempDir("check-typeof-export", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

function expected(errors: string[]) {
  return { errors: [...errors].sort(), exitCode: errors.length ? 1 : 0 };
}

describe("the type of an export that shares its name with another can be named", () => {
  test.each([
    [
      "export { X } from './d';\nexport function X() { return 1; }\nexport function f(x: typeof X) { return x as any; }\nexport declare const v: typeof X;\n",
      ["a.ts:1:10 TS2305", "a.ts:1:10 TS2323", "a.ts:2:17 TS2323"],
    ],
    [
      "export type { X } from './d';\nexport class X { p = 1 }\nexport function f(x: typeof X) { return x as any; }\nexport declare const v: typeof X;\n",
      ["a.ts:1:15 TS2305", "a.ts:1:15 TS2323", "a.ts:2:14 TS2323"],
    ],
    [
      "export { Y as X } from './d';\nexport enum X { a }\nexport function f(x: typeof X) { return x as any; }\nexport declare const v: typeof X;\n",
      ["a.ts:1:10 TS2305"],
    ],
    [
      "export * as X from './d';\nexport const X = { a: 1 };\nexport function f(x: typeof X) { return x as any; }\nexport declare const v: typeof X;\n",
      ["a.ts:1:8 TS2323", "a.ts:1:8 TS2440", "a.ts:2:14 TS2323"],
    ],
    [
      "export { X } from './d';\nexport namespace X { export const a = 1; }\nexport function f(x: typeof X) { return x as any; }\nexport declare const v: typeof X;\n",
      ["a.ts:1:10 TS2305"],
    ],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": text, "d.ts": "export {};\n" })).toEqual(expected(errors));
  });
});

describe("other names", () => {
  test.each([
    // TypeScript 7.0.2 also reports TS4078 at a.ts:3:22, for `X` in the type of `x`. Since 7.1, `tsc --noEmit` reports
    // the errors of declaration files only if there are no other errors, and this program has TS2305.
    [
      "export { X } from './d';\nexport interface X { a: 1 }\nexport function f(x: X) { return x as any; }\n",
      ["a.ts:1:10 TS2305"],
    ],
    ["const X = 1;\nexport declare const v: typeof X;\n", []],
    ["namespace N { export const X = 1; }\nexport declare const v: typeof N.X;\n", []],
    ["export namespace M { class X { p = 1 } export declare const v: typeof X; }\n", []],
  ])("%j", async (text, errors) => {
    expect(await check({ "a.ts": text, "d.ts": "export {};\n" })).toEqual(expected(errors));
  });
});
