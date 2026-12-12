// `import()` of a CommonJS package gives an object type made by a spread. A variable has the widened type, so under
// `isolatedDeclarations` it has to be annotated. The errors are those of TypeScript 7.0.2.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const library = {
  "package.json": JSON.stringify({ name: "self", type: "module" }),
  "node_modules/lib/package.json": JSON.stringify({
    name: "lib",
    version: "1.0.0",
    exports: { ".": "./dist/index.d.ts" },
  }),
  "node_modules/lib/dist/index.d.ts": "export declare const c: { a: 1 };\nexport default c;\n",
};

async function check(source: string, threads: number) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    declaration: true,
    isolatedDeclarations: true,
    target: "esnext",
    module: "nodenext",
    types: [],
  };
  using dir = tempDir("check-awaited-import", {
    ...library,
    "a.ts": source,
    "tsconfig.json": JSON.stringify({ compilerOptions, include: ["*.ts"] }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/a\.ts\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]} ${m[3]}`,
  );
  return { errors, exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["const", "export const x = await import('lib');", "1:14 TS9010"],
    ["let", "export let x = await import('lib');", "1:12 TS9010"],
    ["a default export", "export default await import('lib');", "1:16 TS9037"],
    ["a tuple", "export const x = [await import('lib')] as const;", "1:19 TS9013"],
    ["a property", "export const x = { a: await import('lib') };", "1:23 TS9013"],
    ["parentheses", "export const x = (await import('lib'));", "1:14 TS9010"],
    ["satisfies", "export const x = await import('lib') satisfies object;", "1:14 TS9010"],
    ["a conditional expression", "export const x = 1 ? await import('lib') : 2;", "1:14 TS9010"],
    ["a variable exported by name", "const x = await import('lib');\nexport { x };", "1:7 TS9010"],
    ["a variable in an exported type", "const x = await import('lib');\nexport type T = typeof x;", "1:7 TS9010"],
  ])("a declaration that has to be annotated: %s", async (_, source, error) => {
    expect(await check(source + "\n", threads)).toEqual({ errors: [error], exitCode: 1 });
  });

  test("the promise itself isn't widened", async () => {
    expect(await check("export const x = import('lib');\n", threads)).toEqual({ errors: [], exitCode: 0 });
  });
});
