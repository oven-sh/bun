// Whatever resolves a misplaced `export =` first reports its missing name, and a missing name elsewhere does, where TypeScript
// looks for names like it. Two messages deep, where an error is discarded, the name of the `export =` is never reported.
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
    name: "a function with a `with` statement",
    text: `export {};
function f(x: typeof f['a']): x is Missing { function g() { with (z) 1 } return true; }
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(2,61): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,61): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,67): error TS2304: Cannot find name 'z'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  {
    name: "a `with` statement in a loop that doesn't end",
    text: `export {};
function f(x: typeof f['a']): x is Missing { try { for (;;) function g() { with (z) 1 } } catch { } finally { } }
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(2,31): error TS2355: A function whose declared type is neither 'undefined', 'void', nor 'any' must return a value.",
      "a.ts(2,76): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,76): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,82): error TS2304: Cannot find name 'z'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  {
    name: "all of it in unreachable code",
    text: `export {};
for (; true; ) function f(x: typeof f['a']): x is Missing { try { for (;;) function g() { with (z) 1 } } catch { } finally { } }
for (const v of []) export = y;
`,
    errors: [
      "a.ts(2,27): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,39): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(2,46): error TS2355: A function whose declared type is neither 'undefined', 'void', nor 'any' must return a value.",
      "a.ts(2,91): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(2,91): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(2,97): error TS2304: Cannot find name 'z'.",
      "a.ts(3,21): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  {
    name: "a missing name in a type that is printed two messages deep",
    text: `export {};
function f(x: typeof f['a']): x is Missing { return true; }
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  {
    name: "the same behind the statement",
    text: `export {};
{ export = y; }
function f(x: typeof f['a']): x is Missing { return true; }
`,
    errors: [
      "a.ts(2,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
    ],
  },
  {
    name: "no missing name in that type",
    text: `export {};
function f(x: typeof f['a']): void {}
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => void'.",
      "a.ts(3,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(3,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a missing name one message deep",
    text: `export {};
function f(): asserts x is (x: Missing) => Error {}
f.a;
{ export = y; }
`,
    errors: [
      "a.ts(2,23): error TS1225: Cannot find parameter 'x'.",
      "a.ts(2,32): error TS2304: Cannot find name 'Missing'.",
      "a.ts(3,3): error TS2339: Property 'a' does not exist on type '() => asserts x is (x: Missing) => Error'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "a missing name before it",
    text: `export {};
missing;
function f(x: typeof f['a']): x is Missing { return true; }
{ export = y; }
`,
    errors: [
      "a.ts(2,1): error TS2304: Cannot find name 'missing'.",
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an import of the file before it",
    text: `import * as self from "./a";
self;
function f(x: typeof f["a"]): x is Missing { return true; }
{ export = y; }
`,
    errors: [
      "a.ts(3,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(3,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "a.ts(4,12): error TS2304: Cannot find name 'y'.",
    ],
  },
  {
    name: "an import of the file behind it",
    text: `function f(x: typeof f["a"]): x is Missing { return true; }
import * as self from "./a";
self;
{ export = y; }
`,
    errors: [
      "a.ts(1,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(1,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  {
    name: "in unreachable code",
    text: `export {};
function f(x: typeof f['a']): x is Missing { return true; }
for (;;) {}
{ export = y; }
`,
    errors: [
      "a.ts(2,12): error TS2502: 'x' is referenced directly or indirectly in its own type annotation.",
      "a.ts(2,24): error TS2339: Property 'a' does not exist on type '(x: any) => x is Missing'.",
      "a.ts(4,3): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ text, errors }) => {
  using dir = tempDir("check-misplaced-export-equals-in-messages", {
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
