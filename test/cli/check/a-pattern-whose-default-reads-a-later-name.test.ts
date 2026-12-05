import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] },
});

// The message prints the type of `b`, which requests the type that the pattern implies for the initializer, which checks
// the default again. That ran out of stack, and an error that isn't one was reported at the function.
test.each([
  ["var [a = b.p, b] = [, () => 1];\n", ["main.ts(1,12): error TS2339"]],
  ["var [a = b.p, b] = [1, () => 1];\n", ["main.ts(1,12): error TS2339"]],
  ["var { a = b.p, b } = { b: () => 1 };\n", ["main.ts(1,13): error TS2339"]],
  ["var { a = b.p, b } = { b() { return 1; } };\n", ["main.ts(1,13): error TS2339"]],
  ["function f() {\n  var [a = (b.p), b] = [, () => 1];\n}\n", ["main.ts(2,15): error TS2339"]],
  ["var [a = b.p, b] = [, (): number => 1];\n", ["main.ts(1,12): error TS2339"]],
])("%j", async (program, expected) => {
  using dir = tempDir("check-pattern-default", { "tsconfig.json": tsconfig, "main.ts": program });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 15_000);
  const errors = Array.from((stdout + stderr).matchAll(/main\.ts\(\d+,\d+\): error TS\d+/g), ([error]) => error);
  const ranOutOfStack = stderr.includes("ran out of stack");
  expect({ errors, ranOutOfStack, exitCode }).toEqual({ errors: expected, ranOutOfStack: false, exitCode: 1 });
});
