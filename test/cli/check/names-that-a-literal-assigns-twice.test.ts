// A name that an object literal assigns more than once. Its type is the one of the last value, and has to be the one that each
// of the values has on its own for `isolatedDeclarations` to infer it.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  declaration: true,
  isolatedDeclarations: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

type Case = { name: string; source: string; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "an array after a number",
    source: "export const v = { d: 1, d: [1] };\n",
    errors: [
      "a.ts(1,23): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,26): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "in a nested literal",
    source: "export const v = { c: { d: 1, d: [1] } };\n",
    errors: [
      "a.ts(1,28): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,31): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "two arrays",
    source: "export const v = { d: [1], d: [1] };\n",
    errors: [
      "a.ts(1,23): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.",
      "a.ts(1,28): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(1,31): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "a variable after a number",
    source: "const x = 1;\nexport const v = { d: 1, d: x };\n",
    errors: [
      "a.ts(2,26): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(2,29): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "two numbers",
    source: "export const v = { d: 1, d: 2 };\n",
    errors: ["a.ts(1,26): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "a quoted name",
    source: "export const v = { d: 1 as number, 'd': { a: 1 } };\n",
    errors: [
      "a.ts(1,23): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,36): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "a number and a string that names it",
    source: "export const v = { 1: 1, '1': [1] };\n",
    errors: [
      "a.ts(1,23): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,26): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "two names",
    source: "export const v = { a: 1, b: 2, a: [1], b: [2], a: 3 };\n",
    errors: [
      "a.ts(1,29): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,32): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(1,40): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(1,48): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "a literal and then a number",
    source: "export const v = { c: { d: 1, e: [1] }, c: 2 };\n",
    errors: ["a.ts(1,41): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "an empty literal before a string",
    source: 'const base: number = 1;\nexport const v = { a: { b: {}, b: "s" }, s: (base satisfies unknown) };\n',
    errors: [
      "a.ts(2,32): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(2,45): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "an empty literal before undefined",
    source: "const base: number = 1;\nexport const v = { a: { b: {}, b: undefined }, s: (base satisfies unknown) };\n",
    errors: [
      "a.ts(2,32): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(2,57): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "a literal before a literal that assigns a name twice",
    source: "export const v = { b: { q: 1 }, b: { r: 1, r: 2 } };\n",
    errors: [
      "a.ts(1,33): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(1,44): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "two literals that assign a name twice",
    source:
      "const base: number = 1;\nexport const v = { a: { b: { r: 1, r: 2 }, b: { r: 1, r: 2 }, s: (base satisfies unknown) } };\n",
    errors: [
      "a.ts(2,36): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(2,44): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(2,55): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(2,72): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "in a literal with a spread",
    source: 'export const v = { r: { ...{ a: 1 }, z: { b: {}, a: [], b: "a" } } };\n',
    errors: [
      "a.ts(1,25): error TS9015: Objects that contain spread assignments can't be inferred with --isolatedDeclarations.",
      "a.ts(1,57): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
  {
    name: "constants",
    source: "export const v = { a: { b: {} as const, b: true satisfies unknown } } as const;\n",
    errors: ["a.ts(1,41): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "an array after undefined",
    source: "export const v = { a: { b: undefined, b: [] } } as const;\n",
    errors: [
      "a.ts(1,28): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,39): error TS1117: An object literal cannot have multiple properties with the same name.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ source, errors }) => {
  using dir = tempDir("check-names-that-a-literal-assigns-twice", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.ts"] }),
    "a.ts": source,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(1);
});
