import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const invariant = [
  "declare function invariant(condition: false, message: string): never;",
  "declare function invariant(condition: any, message: string): asserts condition;",
];
const fail = [
  "declare function fail(message: string): never;",
  "declare function fail(code: number, message: string): void;",
];

test.each([
  [
    "with an assertion",
    [...invariant, "invariant(true);", "export const x = 1;"],
    [
      "a.ts(3,1): error TS2554: Expected 2 arguments, but got 1.",
      "a.ts(4,1): error TS7027: Unreachable code detected.",
    ],
  ],
  [
    "before a statement",
    [...fail, "export function f() {", "  fail();", "  return 1;", "}"],
    [
      "a.ts(4,3): error TS2554: Expected 1-2 arguments, but got 0.",
      "a.ts(5,3): error TS7027: Unreachable code detected.",
    ],
  ],
  [
    "in place of a return value",
    [...fail, "export function f(): number {", "  fail();", "}"],
    ["a.ts(4,3): error TS2554: Expected 1-2 arguments, but got 0."],
  ],
  [
    "that returns in its first overload",
    [...fail.toReversed(), "export function f(): number {", "  fail();", "}"],
    [
      "a.ts(3,22): error TS2355: A function whose declared type is neither 'undefined', 'void', nor 'any' must return a value.",
      "a.ts(4,3): error TS2554: Expected 1-2 arguments, but got 0.",
    ],
  ],
])("a call that fits no overload %s", async (_, lines, errors) => {
  using dir = tempDir("check-overloads-that-never-return", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, lib: ["esnext"], types: [], allowUnreachableCode: false },
    }),
    "a.ts": lines.join("\n") + "\n",
  });
  const command = [bunExe(), "check", "--no-pretty", "--all"];
  const { stdout } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  expect(stdout.split("\n").filter(line => line.includes("error TS"))).toEqual(errors);
});
