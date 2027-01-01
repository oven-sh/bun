import { describe, expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

async function check(files: Record<string, string>, threads: number) {
  const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "preserve", types: [] };
  using dir = tempDir("check-pattern-defaults", { ...files, "tsconfig.json": JSON.stringify({ compilerOptions }) });
  const command = [bunExe(), "check", "--no-pretty", "--all", `--threads=${threads}`];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" }, 60_000);
  const errors = Array.from(
    (stdout + stderr).matchAll(/([\w.-]+\.ts)\((\d+),(\d+)\): error (TS\d+)/g),
    m => `${m[1]}:${m[2]}:${m[3]} ${m[4]}`,
  );
  return { errors: errors.sort(), exitCode };
}

// The default in a pattern and the value that the pattern takes apart are each other's contextual type.
describe.each([1, 8])("at %d threads", threads => {
  test("the return type of a function in a pattern's default needs itself", async () => {
    const files = {
      "variable.ts": "export const { a = (x: string) => (y: string) => x } = { a: (y: string) => 1 };",
      "parameter.ts": "export const f = ({ a = (x: string) => (y: string) => x } = { a: (y: string) => 1 }) => {};",
      "nested.ts": "export const { p: { a = (x: string) => () => x } } = { p: { a: (y: string) => true } };",
      "array.ts": "export const [a = (x: string) => (y: string) => x] = [(y: string) => 1];",
      "method.ts": "export const { a = (x: string) => { return { b: x }; } } = { a(y: string) { return 1; } };",
    };
    const errors = [
      "array.ts:1:15 TS7023",
      "array.ts:1:55 TS7024",
      "method.ts:1:16 TS7023",
      "method.ts:1:62 TS7023",
      "nested.ts:1:21 TS7023",
      "nested.ts:1:61 TS7023",
      "parameter.ts:1:21 TS7023",
      "parameter.ts:1:63 TS7023",
      "variable.ts:1:16 TS7023",
      "variable.ts:1:58 TS7023",
    ];
    expect(await check(files, threads)).toEqual({ errors, exitCode: 1 });
  });

  test("the return type doesn't need a contextual type", async () => {
    const files = {
      "string.ts": "export const { a = (x: string) => (y: string) => x } = { a: (y: string) => y };",
      "annotated.ts": "export const { a = (x: string): number => 2 } = { a: (y: string) => 1 };",
      "identifier.ts": "export const { a = (x: string) => x } = { a: (y: string) => 1 };",
      "other-statement.ts": `const o = { a: (y: string) => 1 };
export const { a = (x: string) => (y: string) => x } = o;
`,
    };
    expect(await check(files, threads)).toEqual({ errors: [], exitCode: 0 });
  });
});
