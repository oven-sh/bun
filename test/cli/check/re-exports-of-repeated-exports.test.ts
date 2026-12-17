import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-repeated-re-exports", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

describe.each([1, 8])("at %d threads", threads => {
  test("an interface that another file adds", async () => {
    const files = {
      "c.ts": 'export * from "./d";\n',
      "d.ts": "export class A { }\nexport { A };\n",
      "e.ts": 'import "./c";\ndeclare module "./c" { interface A { e: 1 } }\n',
    };
    const errors = ["d.ts:1:14 TS2323", "d.ts:2:10 TS2323", "d.ts:2:10 TS2484", "e.ts:2:34 TS2323"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("one that the re-exporting file adds", async () => {
    const files = {
      "c.ts": 'export * from "./d";\ndeclare module "./c" { interface A { plus: 1 } }\n',
      "d.ts": "export class A { }\nexport { A };\n",
    };
    const errors = ["c.ts:2:34 TS2323", "d.ts:1:14 TS2323", "d.ts:2:10 TS2323", "d.ts:2:10 TS2484"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("an interface added to a constant", async () => {
    const files = {
      "c.ts": 'export * from "./d";\n',
      "d.ts": "export const A = 1;\nexport { A };\n",
      "e.ts": 'import "./c";\ndeclare module "./c" { interface A { e: 1 } }\n',
    };
    const errors = ["d.ts:1:14 TS2323", "d.ts:2:10 TS2323", "d.ts:2:10 TS2484", "e.ts:2:34 TS2323"];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("an export that isn't repeated", async () => {
    const files = {
      "c.ts": 'export * from "./d";\n',
      "d.ts": "export class A { }\n",
      "e.ts": 'import "./c";\ndeclare module "./c" { interface A { e: 1 } }\n',
    };
    const errors: string[] = [];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 0 });
  });
});
