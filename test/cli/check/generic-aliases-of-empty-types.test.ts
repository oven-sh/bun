// A generic alias of an empty object type has type arguments like any other.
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
};

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  [
    "a callback's parameter",
    `type Row<Q> = {};
declare function system<K>(k: K, run: (row: Row<K>) => void): K;
const a: number = system(1, row => {});
const b: string[] = system(["b"], row => {});
`,
    [],
  ],
  [
    "a callback's parameter, where nothing else has the type argument",
    `type Row<Q> = {};
declare function system<K>(run: (row: Row<K>) => void): K;
const a: number = system(row => {});
`,
    [],
  ],
  [
    "a method's parameter and an array of an alias of the alias",
    `type Inner<Q> = {};
type Row<Q> = Inner<Q[]>;
declare function system<K>(k: K, handlers: { one(row: Row<K>): void; all: (rows: Row<K>[]) => void }): K;
const a: string = system(1, { one(row) {}, all: ([row]) => {} });
`,
    ["main.ts(4,7): error TS2322: Type 'number' is not assignable to type 'string'."],
  ],
  [
    "an intersection",
    `type Row<Q> = {};
const a: Row<string> & { id: number } = {};
`,
    ["main.ts(2,7): error TS2741: Property 'id' is missing in type '{}' but required in type '{ id: number; }'."],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-generic-aliases-of-empty-types", {
    "main.ts": text,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^main\.ts\(\d+,\d+\): error .*$/gm);
  expect(Array.from(told, ([line]) => line)).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
