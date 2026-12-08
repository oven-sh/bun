// While the type that a pattern implies for its initializer is computed, the pattern's names are `any` in its own defaults. TypeScript keeps the types of
// annotations that it resolves then, so `typeof a` in the default of `a` is `any` and not a cycle. TS7022 and TS2502 were reported for it.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};
const unassignable = (type: string) => `error TS2322: Type '${type}' is not assignable to type 'never'.`;

// The files, and what TypeScript reports for them.
const programs: Record<string, { files: Record<string, string>; errors?: string[] }> = {
  "a parameter of an arrow function": {
    files: { "a.ts": "export const { a = (x: typeof a) => x } = { a: () => 1 };\nexport const t: never = a;\n" },
    errors: [`a.ts(2,14): ${unassignable("(x: typeof a) => any")}`],
  },
  "a name of a property": {
    files: { "a.ts": "export const { p: a = (x: typeof a) => 1 } = { p: () => 1 };\n" },
  },
  "an element of an array": {
    files: { "a.ts": "export const [a = (x: typeof a) => x] = [() => 1];\n" },
  },
  "a pattern in a pattern": {
    files: { "a.ts": "export const { o: { a = (x: typeof a) => x } = { a: () => 2 } } = { o: { a: () => 1 } };\n" },
  },
  "a method": {
    files: { "a.ts": "export let { a = { m(x: typeof a) { return 1; } } } = { a: { m() { return 1; } } };\n" },
  },
  "a list of the type": {
    files: { "a.ts": "export const { a = (x: (typeof a)[]) => x } = { a: () => 1 };\nexport const t: never = a;\n" },
    errors: [`a.ts(2,14): ${unassignable("((x: any[]) => any[]) | (() => number)")}`],
  },
  "two names": {
    files: {
      "a.ts": "export const { a = (x: typeof b) => x, b = (x: typeof a) => x } = { a: () => 1, b: () => 2 };\n",
    },
  },
  "a pattern that is a parameter": {
    files: {
      "a.ts":
        "export function f({ a = (x: typeof a) => x } = { a: () => 1 }) { return a; }\nexport const t: never = f();\n",
    },
    errors: [`a.ts(2,14): ${unassignable("(x: typeof a) => any")}`],
  },
  "a reader in an earlier file": {
    files: {
      "a.ts": 'import { b } from "./b";\nexport const t: never = b;\n',
      "b.ts": "export const { b = (x: typeof b) => x } = { b: () => 1 };\n",
    },
    errors: [`a.ts(2,14): ${unassignable("(x: typeof b) => any")}`],
  },
  "an assertion in an array": {
    files: { "a.ts": "export const { a = [null! as typeof a] } = { a: 1 };\n" },
  },
  "an assertion in a conditional expression": {
    files: { "a.ts": "export const [a = Math.random() ? (null! as typeof a) : 2] = [1];\n" },
  },
  "an assertion in an object": {
    files: { "a.ts": "export const { a = { b: null! as { c: typeof a } } } = { a: null };\n" },
  },
  "a union": {
    files: { "a.ts": "export const { a = (x: typeof a | null): number => 1 } = { a: () => 1 };\n" },
  },
  "a return type": {
    files: { "a.ts": "export const { a = (x?: keyof typeof a): keyof typeof a => null! as any } = { a: 1 };\n" },
  },
  "a parameter's pattern": {
    files: { "a.ts": "export function f({ a = [null! as typeof a] } = { a: 1 }) {}\n" },
  },
  // Nothing requests the type that the pattern implies, so it's a cycle.
  "an initializer without a function": {
    files: { "a.ts": "const o = { a: () => 1 };\nexport const { a = (x: typeof a) => x } = o;\n" },
    errors: [
      "a.ts(2,16): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  },
  "an assertion, with a variable as the initializer": {
    files: { "a.ts": "const o = { a: 1 };\nexport const { a = [null! as typeof a] } = o;\n" },
    errors: [
      "a.ts(2,16): error TS7022: 'a' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, errors = [] } = programs[name];
  using dir = tempDir("check-defaults-that-name-their-own-pattern", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: Object.keys(files) }),
    ...files,
  });
  for (const threads of [1, 2, 4, 8, 64]) {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    const found = stdout.split("\n").filter(line => line.includes("error TS"));
    expect({ threads, errors: found, exitCode }).toEqual({ threads, errors, exitCode: errors.length ? 1 : 0 });
  }
});
