import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    declaration: true,
    target: "esnext",
    module: "preserve",
    types: [],
  };
  using dir = tempDir("check-exports-from-itself", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["an enum", "export enum E { a }\nexport const x: E = E.a;"],
    ["an interface", "export interface E { a: 1 }\nexport function f(e: E): E { return e; }"],
    ["a type alias", "export type E = string;\nexport const x: E = '';"],
    ["a namespace", "export namespace E { export type T = 1 }\nexport const x: E.T = 1;"],
    ["an import alias of it", "export namespace E { export interface I {} }\nexport import J = E;"],
  ])("%s that the file also exports from itself can be named in its declarations", async (_, declaration) => {
    expect(await check({ "a.ts": `export { E } from "./a";\n${declaration}\n` }, threads)).toEqual({
      errors: ["a.ts:1:10 TS2484"],
      exitCode: 1,
    });
    expect(await check({ "a.ts": `${declaration}\nexport { E as E } from "./a";\n` }, threads)).toEqual({
      errors: ["a.ts:3:10 TS2484"],
      exitCode: 1,
    });
  });

  test("a class that the file also exports from itself", async () => {
    const a = 'export { E } from "./a";\nexport class E {}\nexport const x: E = new E();\n';
    expect(await check({ "a.ts": a }, threads)).toEqual({
      errors: ["a.ts:1:10 TS2323", "a.ts:1:10 TS2484", "a.ts:2:14 TS2323"],
      exitCode: 1,
    });
  });

  test("a type-only export from itself", async () => {
    const a = 'export type { E } from "./a";\nexport enum E { a }\nexport const x: E = E.a;\n';
    expect(await check({ "a.ts": a }, threads)).toEqual({ errors: ["a.ts:1:15 TS2484"], exitCode: 1 });
  });

  // TypeScript 7.0.2 also reports TS4025 for `E` in the type of `x`, at a.ts:3:17. Under `noEmit`, 7.1 reports the
  // errors of declaration files only if there are no other errors, and this program always has TS2484.
  test("an export of the same name from another file doesn't make the file's own one visible", async () => {
    const files = {
      "a.ts": 'export { E } from "./b";\nexport enum E { a }\nexport const x: E = E.a;\n',
      "b.ts": "export enum E { a }\n",
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:10 TS2484"], exitCode: 1 });
  });
});
