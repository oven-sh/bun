import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-late-bound-accessors", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("a property and a getter", async () => {
    const files = {
      "a.ts": 'const k = "a";\nexport class C { [k]: string = "x"; get [k](): number { return 1; } }\n',
    };
    const errors = ["a.ts:2:18 TS2300", "a.ts:2:18 TS2322", "a.ts:2:41 TS2300"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a property and a setter", async () => {
    const files = {
      "a.ts": 'enum E { a }\nexport class C { [E.a]: string = "x"; set [E.a](v: number) {} }\n',
    };
    const errors = ["a.ts:2:18 TS2300", "a.ts:2:18 TS2322", "a.ts:2:43 TS2300"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a unique symbol", async () => {
    const files = {
      "a.ts": 'const k = Symbol();\nexport class C { [k]: string = "x"; get [k](): number { return 1; } }\n',
    };
    const errors = ["a.ts:2:18 TS2300", "a.ts:2:18 TS2322", "a.ts:2:41 TS2300"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("static members", async () => {
    const files = {
      "a.ts": 'const k = "a";\nexport class C { static [k]: string = "x"; static get [k](): number { return 1; } }\n',
    };
    const errors = ["a.ts:2:25 TS2300", "a.ts:2:25 TS2322", "a.ts:2:55 TS2300"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a static getter", async () => {
    const files = {
      "a.ts": 'const k = "a";\nexport class C { [k]: string = "x"; static get [k](): number { return 1; } }\n',
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });
});
