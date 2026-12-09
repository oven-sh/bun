import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(text: string) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  const files = { "a.ts": text, "tsconfig.json": JSON.stringify({ compilerOptions }) };
  using dir = tempDir("check-missing-base", files);
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/(\w+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

const circular = ["a.ts:2:19 TS2339", "a.ts:2:7 TS2310", "a.ts:2:7 TS2506"];
test.each([
  ["protected static other = 1;", circular],
  ["protected static other() {}", circular],
  ["private static other = 1;", ["a.ts:2:19 TS2339"]],
  ["static other = 1;", ["a.ts:2:19 TS2339"]],
  ["protected other = 1;", ["a.ts:2:19 TS2339"]],
])("class A { %s }", async (member, errors) => {
  expect(await check(`class A { ${member} }\nclass B extends A.Missing {}\nexport {};\n`)).toEqual({
    errors,
    exitCode: 1,
  });
});
