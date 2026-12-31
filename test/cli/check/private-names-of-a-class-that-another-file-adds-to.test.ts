import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-private-names", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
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
    ["interface B {}", "#h = 1;", "a.ts:4:14 TS2741"],
    ["", "#h = 1;", "a.ts:4:14 TS2322"],
    ["interface B {}", "#g = 1;", "a.ts:4:14 TS2741"],
  ])("`%s` is added, and the other class has `%s`", async (added, member, error) => {
    const a = `export class B { #h = 1; }\nexport class D { ${member} }\ndeclare const b: B;\nexport const d: D = b;\n`;
    const b = `export {};\ndeclare module "./a" { ${added} }\n`;
    expect(await check({ "a.ts": a, "b.ts": b }, threads)).toEqual({ errors: [error], exitCode: 1 });
  });
});
