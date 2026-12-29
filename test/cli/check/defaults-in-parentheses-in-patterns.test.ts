// A default in parentheses in a pattern, whose initializer mentions a name of the pattern. The type of the default asked for that of the initializer, and
// that one for the type that the pattern implies, which begins with the default.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each([
  ["an object", "let [name = ({})] = same(name) || {};", ["2,6 TS7022", "2,26 TS2448"]],
  ["an array", "let { name = ([]) } = same(name) || {};", ["2,7 TS7022", "2,28 TS2448"]],
  ["a function", "let [name = (() => 1)] = [same(name)];", ["2,6 TS7022", "2,32 TS2448"]],
  ["in a parameter", "function f([name = ({})] = [same(name)]) {}", ["2,13 TS7022", "2,34 TS2373"]],
] as [string, string, string[]][])("a default in parentheses in a pattern: %s", async (_, statement, expected) => {
  using dir = tempDir("check-default-in-parentheses", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [] } }),
    "main.ts": `declare function same<T>(value: T): T;\n${statement}\nexport {};\n`,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.ts\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
});
