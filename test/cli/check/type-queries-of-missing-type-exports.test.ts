import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = {
    strict: true,
    noEmit: true,
    target: "esnext",
    module: "esnext",
    moduleResolution: "bundler",
    types: [],
    skipLibCheck: true,
  };
  using dir = tempDir("check-missing-type-exports", {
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
  test("a package that isn't installed", async () => {
    const files = {
      "node_modules/p/package.json": '{"name": "p", "types": "index.d.ts"}',
      "node_modules/p/index.d.ts": 'export type { Foo } from "missing";\n',
      "a.ts": 'import type * as t from "p";\nimport * as v from "p";\nexport let a: typeof t.Foo, b: typeof v.Foo;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });

  test("a name that the other file doesn't export", async () => {
    const files = {
      "a.ts": 'export type { Nope as T } from "./b";\n',
      "b.ts": "export const y = 1;\n",
      "u.ts": 'import type * as t from "./a";\nexport let a: typeof t.T;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["a.ts:1:15 TS2305"], exitCode: 1 });
  });

  test("a type that has no value", async () => {
    const files = {
      "a.ts": 'export type { T } from "./b";\n',
      "b.ts": "export type T = 1;\n",
      "u.ts": 'import type * as t from "./a";\nexport let a: typeof t.T;\n',
    };
    expect(await check(files, threads)).toEqual({ errors: ["u.ts:2:24 TS2339"], exitCode: 1 });
  });
});
