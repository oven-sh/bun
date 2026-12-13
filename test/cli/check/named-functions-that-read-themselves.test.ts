// A function that reads a property of its own name gets TS2339 for the missing property, and its return type is
// inferred all the same: the message, which prints the function's type, waits until the file has been checked.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, noEmit: true, target: "esnext", module: "esnext", lib: ["esnext"], types: [] },
});

// The errors are those of TypeScript 7.1. 7.0.2 prints the message where the property is read, in the middle of the
// inference of the return type, so it also has TS7023 in the last three cases: at the function's name, or at the
// variable's for the function without one. It has none where the function is an argument, whose context has asked for
// the type already.
test.concurrent.each<[string, string, string[]]>([
  [
    "an argument",
    `[1].map(function item(n: number) { return item.id + ""; });
export {};
`,
    ["(1,48) TS2339"],
  ],
  [
    "an argument of a generic call",
    `declare function call<U>(callback: (n: number) => U, value: U): U;
export const run = () => [call(function item(n) { return item.id + ""; }, 1)];
`,
    ["(2,41) TS2345", "(2,63) TS2339"],
  ],
  [
    "a variable",
    `export const item = function () { return item.id + ""; };
`,
    ["(1,47) TS2339"],
  ],
  [
    "a property",
    `export const box = { item: function item(n: number) { return item.id + ""; } };
`,
    ["(1,67) TS2339"],
  ],
  [
    "a function declaration",
    `export function item() { return item.id + ""; }
`,
    ["(1,38) TS2339"],
  ],
])("%s", async (_, program, errors) => {
  using dir = tempDir("check-named-functions-that-read-themselves", { "tsconfig.json": tsconfig, "main.ts": program });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts(\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`), exitCode }).toEqual({
    told: errors,
    exitCode: errors.length > 0 ? 1 : 0,
  });
});
