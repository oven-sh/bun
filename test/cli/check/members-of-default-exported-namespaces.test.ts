import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-namespaces-of-default-exports", {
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
  test("an interface and an exported namespace", async () => {
    const files = {
      "a.ts": 'import E from "pk";\nexport const x: E.E = null!;\n',
      "s.d.ts": 'declare module "pk" { export namespace E { let q: 1; } interface E { z: 1 } export default E; }\n',
    };
    const errors = ["a.ts:2:19 TS2694"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a type of the namespace", async () => {
    const files = {
      "a.ts": 'import E from "pk";\nexport const x: E.T = null!;\n',
      "s.d.ts":
        'declare module "pk" { export namespace E { let q: 1; type T = 1; } interface E { z: 1 } export default E; }\n',
    };
    const errors = ["a.ts:2:19 TS2694"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("in a module", async () => {
    const files = {
      "a.ts": 'import E from "./c";\nexport const x: E.E = null!;\n',
      "c.ts": "export namespace E { export let q: 1; }\ninterface E { z: 1 }\nexport default E;\n",
    };
    const errors = ["a.ts:2:19 TS2694"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a member of the default export of a namespace import", async () => {
    const files = {
      "a.ts": 'import * as ns from "pk";\nexport const x: ns.default.E = null!;\n',
      "s.d.ts": 'declare module "pk" { export namespace E { let q: 1; } interface E { z: 1 } export default E; }\n',
    };
    const errors = ["a.ts:2:28 TS2694"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a value of the namespace", async () => {
    const files = {
      "a.ts": 'import E from "pk";\nexport const x: typeof E.q = 1;\n',
      "s.d.ts": 'declare module "pk" { export namespace E { let q: 1; } interface E { z: 1 } export default E; }\n',
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });
});
