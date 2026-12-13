import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-protected-members", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("a property", async () => {
    const files = {
      "a.ts": "export class C { protected pt = 1; }\nexport class D extends C {}\n",
      "b.ts": 'import "./a";\ndeclare module "./a" { interface D { pt: number } }\n',
    };
    const errors = ["a.ts:2:14 TS2415", "b.ts:2:34 TS2430"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a property of a class in a third file", async () => {
    const files = {
      "c.ts": "export class C { protected pt = 1; }\n",
      "a.ts": 'import { C } from "./c";\nexport class D extends C {}\n',
      "b.ts": 'import "./a";\ndeclare module "./a" { interface D { pt: number } }\n',
    };
    const errors = ["a.ts:2:14 TS2415", "b.ts:2:34 TS2430"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("a method", async () => {
    const files = {
      "a.ts": "export class C { protected pt() {} }\nexport class D extends C {}\n",
      "b.ts": 'import "./a";\ndeclare module "./a" { interface D { pt(): void } }\n',
    };
    const errors = ["a.ts:2:14 TS2415", "b.ts:2:34 TS2430"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("in a script", async () => {
    const files = {
      "a.ts": "declare class Gc { protected pt: number }\ndeclare class Gd extends Gc {}\n",
      "b.ts": "interface Gd { pt: number }\n",
    };
    const errors = ["a.ts:2:15 TS2415", "b.ts:1:11 TS2430"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("in the class's file", async () => {
    const files = {
      "a.ts": "export class C { protected pt = 1; }\nexport class D extends C {}\nexport interface D { pt: number }\n",
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });

  test("a class that makes it public", async () => {
    const files = {
      "a.ts": "export class C { protected pt = 1; }\nexport class D extends C { pt = 2; }\n",
      "b.ts": 'import "./a";\ndeclare module "./a" { interface D { pt: number } }\n',
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });
});
