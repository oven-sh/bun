// The declaration of an object that spreads a module repeats the type written in the module's `export default`. The errors
// are those of TypeScript 7.0.2.
import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const library = {
  "node_modules/lib/package.json": JSON.stringify({
    name: "lib",
    version: "1.0.0",
    exports: { ".": { types: "./dist/index.d.ts" } },
  }),
  "node_modules/lib/dist/hidden.d.ts": "export interface Hidden { h: 1 }\n",
  "node_modules/lib/dist/index.d.ts": [
    "import { Hidden } from './hidden.js';",
    "export declare function make(): Hidden;",
    "export declare const c: { s: Hidden };",
    "export type Fn = () => Hidden;",
    "",
  ].join("\n"),
};

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    declaration: true,
    target: "esnext",
    module: "preserve",
    moduleResolution: "bundler",
    types: [],
  };
  using dir = tempDir("check-spread-default", {
    ...library,
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions, include: ["*.ts"] }),
  });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const inferred = "export default null! as Awaited<typeof import('lib')>['c'];\n";

describe.each([1, 8])("at %d threads", threads => {
  test.each([
    ["an indexed type of an import type", inferred],
    ["a type query", "export default null! as typeof import('lib').c;\n"],
    ["a type argument", "import * as lib from 'lib';\nexport default null! as ReturnType<lib.Fn>;\n"],
    ["parentheses", "import * as lib from 'lib';\nexport default (null! as ReturnType<lib.Fn>);\n"],
    ["a type assertion", "import * as lib from 'lib';\nexport default <ReturnType<lib.Fn>>null!;\n"],
  ])("a spread of a default export with a type that's written: %s", async (_, a) => {
    const spreads = [
      "export const o = { ...a };",
      "export default { ...a };",
      "export function f() { return { ...a, z: 1 }; }",
      "export class C { p = { ...a }; }",
    ];
    const b = "import * as a from './a';\n" + spreads.join("\n") + "\n";
    expect(await check({ "a.ts": a, "b.ts": b }, threads)).toEqual({ errors: [], exitCode: 0 });
  });

  test("in `export =`", async () => {
    const b = "import * as a from './a';\nexport = { ...a };\n";
    expect(await check({ "a.ts": inferred, "b.ts": b }, threads)).toEqual({ errors: [], exitCode: 0 });
  });

  test("a spread of a default export without a written type", async () => {
    const files = {
      "a.ts": "import { make } from 'lib';\nexport default make();\n",
      "b.ts": "import * as a from './a';\nexport const o = { ...a };\n",
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:2:1 TS2883", "b.ts:2:14 TS2883"], exitCode: 1 });
  });

  test("a default export of a name, and a spread of the value", async () => {
    const files = {
      "a.ts": "import * as lib from 'lib';\nconst x: ReturnType<lib.Fn> = null!;\nexport default x;\n",
      "b.ts": "import * as a from './a';\nexport const o = { ...a };\n",
      "c.ts": inferred,
      "d.ts": "import c from './c';\nexport const o = { ...c };\n",
    };
    expect(await check(files, threads)).toEqual({ errors: ["b.ts:2:14 TS2883", "d.ts:2:14 TS2883"], exitCode: 1 });
  });
});
