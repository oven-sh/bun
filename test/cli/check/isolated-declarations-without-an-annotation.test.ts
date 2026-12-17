// What `isolatedDeclarations` asks an annotation for.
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
  skipLibCheck: true,
  declaration: true,
  isolatedDeclarations: true,
};

type Case = { name: string; files: Record<string, string>; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a type inferred from a key",
    files: {
      "a.ts": `declare function typeWithKey<T>(key: keyof T): T;
export const a = typeWithKey("a");
declare const key: "a" | "b";
export const b = typeWithKey(key);
`,
    },
    errors: [
      "a.ts(2,14): error TS9010: Variable must have an explicit type annotation with --isolatedDeclarations.",
      "a.ts(4,14): error TS9010: Variable must have an explicit type annotation with --isolatedDeclarations.",
    ],
  },
  {
    name: "accessors with a computed name",
    files: {
      "a.ts": `export class A {
  get [Symbol.toPrimitive]() {
    return "";
  }
  set [Symbol.toPrimitive](value) {}
  get [Symbol.toStringTag](): string {
    return "";
  }
  set [Symbol.toStringTag](value) {}
  get ["a"](): string {
    return "";
  }
  set ["a"](value) {}
}
`,
    },
    errors: [
      "a.ts(5,28): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.",
      "a.ts(9,28): error TS9009: At least one accessor must have an explicit type annotation with --isolatedDeclarations.",
    ],
  },
  {
    name: "a base class in parentheses",
    files: {
      "a.ts": `export class A extends (null) {}
export class B extends null {}
export class C {}
export class D extends (C) {}
`,
    },
    errors: [
      "a.ts(1,24): error TS9021: Extends clause can't contain an expression with --isolatedDeclarations.",
      "a.ts(4,24): error TS9021: Extends clause can't contain an expression with --isolatedDeclarations.",
    ],
  },
];

test.concurrent.each(cases)("$name", async ({ files, errors }) => {
  using dir = tempDir("check-isolated-declarations-without-an-annotation", {
    ...files,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  expect((stdout + stderr).split(/\r?\n/).filter(line => line.includes(": error TS"))).toEqual(errors);
  expect(exitCode).toBe(1);
});
