// An error about the `this` of a call is reported at the call, which may be in parentheses, or at the object that it's called on.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] };

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a call in parentheses",
    "(f());",
    [
      "a.ts(2,2): error TS2684: The 'this' context of type 'void' is not assignable to method's 'this' of type '{ a: number; }'.",
    ],
  ],
  ["a call in parentheses after a comment directive", "void (\n  // @ts-expect-error\n  f()\n);", []],
  [
    "an object in parentheses",
    "declare const o: { a: string; f: typeof f };\n(o).f();",
    [
      "a.ts(3,1): error TS2684: The 'this' context of type '{ a: string; f: (this: { a: number; }) => void; }' is not assignable to method's 'this' of type '{ a: number; }'.",
    ],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-this", {
    "a.ts": `declare function f(this: { a: number }): void;\n${text}\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).match(/^\w+\.ts\(\d+,\d+\): error .*$/gm) ?? []).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
