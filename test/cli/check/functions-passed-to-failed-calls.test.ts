// Functions with patterns as parameters, passed to a call with another argument that's wrong.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const map = "declare function map<T, U>(name: string, f: (value: T) => U): U;\n";
const wrongArgument = "error TS2345: Argument of type 'number' is not assignable to parameter of type 'string'.";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "an object pattern",
    `${map}map(1, ({ a, b }) => [a, b]);\n`,
    [
      `a.ts(2,5): ${wrongArgument}`,
      "a.ts(2,11): error TS2339: Property 'a' does not exist on type 'unknown'.",
      "a.ts(2,14): error TS2339: Property 'b' does not exist on type 'unknown'.",
    ],
  ],
  [
    "an array pattern",
    `${map}map(1, ([a, b]) => a);\n`,
    [
      `a.ts(2,5): ${wrongArgument}`,
      "a.ts(2,9): error TS2488: Type 'unknown' must have a '[Symbol.iterator]()' method that returns an iterator.",
    ],
  ],
  [
    "a rest element",
    `${map}map(1, ({ a, ...b }) => b);\n`,
    [`a.ts(2,5): ${wrongArgument}`, "a.ts(2,17): error TS2700: Rest types may only be created from object types."],
  ],
  [
    "a constructor",
    `declare class Mapper<T> {
  constructor(name: string, f: (value: T) => void);
}
new Mapper(1, ({ a }) => a);
`,
    [`a.ts(4,12): ${wrongArgument}`, "a.ts(4,18): error TS2339: Property 'a' does not exist on type 'unknown'."],
  ],
  [
    "another number of arguments",
    `${map}map("name", ({ a }) => a, 1);\n`,
    ["a.ts(2,27): error TS2554: Expected 2 arguments, but got 3."],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-functions-passed-to-failed-calls", {
    "a.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^a\.ts\((\d+),(\d+)\): error .*$/gm);
  const sorted = [...told].sort((a, b) => +a[1] - +b[1] || +a[2] - +b[2]);
  expect(sorted.map(([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(1);
});
