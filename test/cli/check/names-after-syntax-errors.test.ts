// A syntax error marks the node that the parser finishes next. If that is the name of a property, `isolatedDeclarations` reports
// the name and infers nothing from the object literal.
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
    name: "an identifier",
    source: "export const v = { a: 1 b: 2 };\n",
    errors: [
      "a.ts(1,25): error TS1005: ',' expected.",
      "a.ts(1,25): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "a string",
    source: "export const v = { a: 1 'b': 2 };\n",
    errors: [
      "a.ts(1,25): error TS1005: ',' expected.",
      "a.ts(1,25): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "a number",
    source: "export const v = { a: 1 0: 2 };\n",
    errors: [
      "a.ts(1,25): error TS1005: ',' expected.",
      "a.ts(1,25): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "a method",
    source: "export const v = { a: 1 b(): void {} };\n",
    errors: [
      "a.ts(1,25): error TS1005: ',' expected.",
      "a.ts(1,25): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "a getter",
    source: "export const v = { a: 1 get b(): number { return 1; } };\n",
    errors: [
      "a.ts(1,25): error TS1005: ',' expected.",
      "a.ts(1,29): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "the first name of a literal",
    source: "export const v = { ) b: 2 };\n",
    errors: [
      "a.ts(1,20): error TS1136: Property assignment expected.",
      "a.ts(1,22): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "a literal after the error",
    source: "export const v = [1 { b: 2 }] as const;\n",
    errors: [
      "a.ts(1,21): error TS1005: ',' expected.",
      "a.ts(1,23): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "a second comma",
    source: "export const v = { a: 1,, b: 2 };\n",
    errors: [
      "a.ts(1,25): error TS1136: Property assignment expected.",
      "a.ts(1,27): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "a missing value",
    source: "export const v = { a: ; b: 2 };\n",
    errors: [
      "a.ts(1,22): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,23): error TS1109: Expression expected.",
      "a.ts(1,25): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "two names in a nested literal",
    source: "export const v = { x: { a: 1 b: 2 ) c: 3 }, d: 4 };\n",
    errors: [
      "a.ts(1,30): error TS1005: ',' expected.",
      "a.ts(1,30): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
      "a.ts(1,35): error TS1005: ',' expected.",
      "a.ts(1,37): error TS9039: Type containing private name 'c' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "a name that the literal assigns twice",
    source: "export const v = { e: { c: 1 }, e: ((x: number) => {} as const), 'e': { a: 1 } } as const;\n",
    errors: [
      "a.ts(1,55): error TS1005: ')' expected.",
      "a.ts(1,63): error TS1005: ',' expected.",
      "a.ts(1,64): error TS1136: Property assignment expected.",
      "a.ts(1,66): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "a missing name",
    source: "export const v = { a: 1, .b: 1 };\n",
    errors: [
      "a.ts(1,25): error TS9039: Type containing private name '' can't be used with --isolatedDeclarations.",
      "a.ts(1,26): error TS1003: Identifier expected.",
      "a.ts(1,26): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,28): error TS1005: ',' expected.",
      "a.ts(1,30): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,31): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,32): error TS1005: ':' expected.",
    ],
  },
  {
    name: "a computed name without its bracket",
    source: "export const v = { a: 1, ['b' c]: 2 };\n",
    errors: [
      "a.ts(1,26): error TS9038: Computed property names on class or object literals cannot be inferred with --isolatedDeclarations.",
      "a.ts(1,31): error TS1005: ']' expected.",
      "a.ts(1,31): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,32): error TS1005: ',' expected.",
      "a.ts(1,33): error TS1136: Property assignment expected.",
      "a.ts(1,35): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,36): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,37): error TS1005: ':' expected.",
    ],
  },
  {
    name: "an accessor without parameters",
    source: "export const v = { get a\n b: 1 };\n",
    errors: [
      "a.ts(1,24): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.",
      "a.ts(2,2): error TS1005: '(' expected.",
      "a.ts(2,2): error TS9039: Type containing private name 'b' can't be used with --isolatedDeclarations.",
    ],
  },
  {
    name: "an accessor without parameters at the end",
    source: "export const v = { ) get a };\n",
    errors: [
      "a.ts(1,20): error TS1136: Property assignment expected.",
      "a.ts(1,26): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.",
      "a.ts(1,28): error TS1005: '(' expected.",
    ],
  },
  {
    name: "a private name",
    source: "export const v = { a: 1, #b: 2 };\n",
    errors: [
      "a.ts(1,26): error TS18016: Private identifiers are not allowed outside class bodies.",
      "a.ts(1,30): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "a modifier is in between",
    source: "export const v = { a: 1 async b(): Promise<void> {} };\n",
    errors: ["a.ts(1,25): error TS1005: ',' expected."],
  },
  {
    name: "a computed name",
    source: "export const v = { a: 1 ) ['b']: 2 };\n",
    errors: ["a.ts(1,25): error TS1005: ',' expected."],
  },
  {
    name: "a missing value in front of a comma",
    source: "export const v = { a:, b: 2 };\n",
    errors: [
      "a.ts(1,22): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,22): error TS1109: Expression expected.",
    ],
  },
  {
    name: "a missing body in front of a comma",
    source: "export const v = { a: () =>, b: 2 };\n",
    errors: [
      "a.ts(1,23): error TS9007: Function must have an explicit return type annotation with --isolatedDeclarations.",
      "a.ts(1,28): error TS1109: Expression expected.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ source, errors }) => {
  using dir = tempDir("check-names-after-syntax-errors", {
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
