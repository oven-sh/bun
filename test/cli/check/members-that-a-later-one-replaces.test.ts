// A member of an object literal that a later member of the same name replaces. Its type isn't part of the literal's type, so
// nothing that its own literals have in common becomes a property of them.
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
    name: "a nested array before an array",
    source: 'export const v = { b: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, {}] };\n',
    errors: ["a.ts(1,66): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "two names in the array",
    source: 'export const v = { b: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, { e: 2 }] };\n',
    errors: ["a.ts(1,66): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "let",
    source: 'export let v = { b: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, {}] };\n',
    errors: ["a.ts(1,64): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "export default",
    source: 'export default { b: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, {}] };\n',
    errors: ["a.ts(1,64): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "a quoted name",
    source: `export const v = { b: { d: [{}, { c: "x" satisfies unknown }] }, 'b': [{ c: 1 }, {}] };\n`,
    errors: ["a.ts(1,66): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "a computed name",
    source: 'export const v = { ["b"]: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, {}] };\n',
    errors: ["a.ts(1,70): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "the place of the first member",
    source:
      'export const v = { b: [{}], a: (1 as any) ? { c: "y" satisfies unknown } : {}, b: [{ c: "z" satisfies unknown }, {}] };\n',
    errors: [
      "a.ts(1,23): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.",
      "a.ts(1,32): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,54): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
      "a.ts(1,80): error TS1117: An object literal cannot have multiple properties with the same name.",
      "a.ts(1,93): error TS9013: Expression type can't be inferred with --isolatedDeclarations.",
    ],
  },
  {
    name: "ten members",
    source:
      'export const v = { p0: 0, p1: 1, p2: 2, p3: 3, p4: 4, p5: 5, p6: 6, b: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, {}], p7: 7 };\n',
    errors: ["a.ts(1,115): error TS1117: An object literal cannot have multiple properties with the same name."],
  },
  {
    name: "no repeated name",
    source: 'export const v = { a: { d: [{}, { c: "x" satisfies unknown }] }, b: [{ c: 1 }, {}] };\n',
    errors: [
      "a.ts(1,28): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.",
      "a.ts(1,69): error TS9017: Only const arrays can be inferred with --isolatedDeclarations.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ source, errors }) => {
  using dir = tempDir("check-members-that-a-later-one-replaces", {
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
