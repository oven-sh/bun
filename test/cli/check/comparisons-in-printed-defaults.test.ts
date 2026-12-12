// A message about a comparison prints the type of a parameter from its default, which is that comparison. It's evaluated for its
// type alone then, and reports nothing a second time, where what it looks up would be discarded.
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

type Case = { name: string; text: string; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a comparison in a default",
    text: `const g = function* () { yield f };
function f(value = g === (p => function* () { yield value })) { missing++; }
`,
    errors: [
      "a.ts(2,12): error TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,20): error TS2367: This comparison appears to be unintentional because the types '() => Generator<(value?: any) => void, void, unknown>' and '(p: any) => () => Generator<any, void, unknown>' have no overlap.",
      "a.ts(2,27): error TS7006: Parameter 'p' implicitly has an 'any' type.",
      "a.ts(2,65): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a comparison with a function in a function",
    text: `const g = function* () { yield f };
function f(value = g === (p => () => value)) { missing++; }
`,
    errors: [
      "a.ts(2,12): error TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,20): error TS2367: This comparison appears to be unintentional because the types '() => Generator<(value?: any) => void, void, unknown>' and '(p: any) => () => any' have no overlap.",
      "a.ts(2,27): error TS7006: Parameter 'p' implicitly has an 'any' type.",
      "a.ts(2,48): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a pattern before it",
    text: `const g = function* () { yield f };
function f({}, value = g === (async p => await function* () { yield value })): 1 { for (;;) for (let {} of missing++) 1; }
`,
    errors: [
      "a.ts(2,16): error TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,24): error TS2367: This comparison appears to be unintentional because the types '() => Generator<({}: {}, value?: any) => 1, void, unknown>' and '(p: any) => Promise<() => Generator<any, void, unknown>>' have no overlap.",
      "a.ts(2,37): error TS7006: Parameter 'p' implicitly has an 'any' type.",
      "a.ts(2,108): error TS2304: Cannot find name 'missing'.",
      "a.ts(2,108): error TS2488: Type 'number' must have a '[Symbol.iterator]()' method that returns an iterator.",
    ],
  },
  {
    name: "in the function that captures",
    text: `const g = function* () { yield f };
function f(value = g === (p => function* () { missing++; yield value })) {}
`,
    errors: [
      "a.ts(2,12): error TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,20): error TS2367: This comparison appears to be unintentional because the types '() => Generator<(value?: any) => void, void, unknown>' and '(p: any) => () => Generator<any, void, unknown>' have no overlap.",
      "a.ts(2,27): error TS7006: Parameter 'p' implicitly has an 'any' type.",
      "a.ts(2,47): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "in a function below",
    text: `const g = function* () { yield f };
function f(value = g === (p => function* () { yield value })) { (function () { missing++; }); }
`,
    errors: [
      "a.ts(2,12): error TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,20): error TS2367: This comparison appears to be unintentional because the types '() => Generator<(value?: any) => void, void, unknown>' and '(p: any) => () => Generator<any, void, unknown>' have no overlap.",
      "a.ts(2,27): error TS7006: Parameter 'p' implicitly has an 'any' type.",
      "a.ts(2,80): error TS2304: Cannot find name 'missing'.",
    ],
  },
  {
    name: "a function that returns the other",
    text: `const g = () => f;
function f(value = g === (p => function* () { yield value })) { missing++; }
`,
    errors: [
      "a.ts(2,12): error TS7022: 'value' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "a.ts(2,20): error TS2367: This comparison appears to be unintentional because the types '() => (value?: any) => void' and '(p: any) => () => Generator<any, void, unknown>' have no overlap.",
      "a.ts(2,27): error TS7006: Parameter 'p' implicitly has an 'any' type.",
      "a.ts(2,65): error TS2304: Cannot find name 'missing'.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ text, errors }) => {
  using dir = tempDir("check-comparisons-in-printed-defaults", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
    "a.ts": text,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});
