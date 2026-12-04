// Imports and exports that are the body of a statement don't make a file a module.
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
const redeclared = "error TS2451: Cannot redeclare block-scoped variable 'a'.";
const label = "error TS1344: A label is not allowed here.";
const exported = "error TS1233: An export declaration can only be used at the top level of a namespace or module.";
const imported = "error TS1232: An import declaration can only be used at the top level of a namespace or module.";
const strictWith = "error TS1101: 'with' statements are not allowed in strict mode.";
const unsupportedWith =
  "error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.";

// The errors are those of TypeScript 7.0.2.
test.concurrent.each<[string, string, string[]]>([
  ["a label", "let a = 1; label: export {};", [`1,5): ${redeclared}`, `1,12): ${label}`, `1,19): ${exported}`]],
  [
    "a label, import",
    "let a = 1; label: import './b';",
    [`1,5): ${redeclared}`, `1,12): ${label}`, `1,19): ${imported}`],
  ],
  ["if", "let a = 1; if (1) export {};", [`1,5): ${redeclared}`, `1,19): ${exported}`]],
  ["for", "let a = 1; for (;;) export {};", [`1,5): ${redeclared}`, `1,21): ${exported}`]],
  ["while", "let a = 1; while (0) export {};", [`1,5): ${redeclared}`, `1,22): ${exported}`]],
  [
    "with",
    "let a = 1; with (a) export {};",
    [`1,5): ${redeclared}`, `1,12): ${strictWith}`, `1,12): ${unsupportedWith}`],
  ],
])("%s", async (_, text, errors) => {
  using dir = tempDir("check-misplaced-module-statements", {
    "a.ts": text + "\n",
    "b.ts": text + "\n",
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  for (const file of ["a", "b"]) {
    const told = (stdout + stderr).matchAll(new RegExp(`^${file}\\.ts\\((\\d+),(\\d+)\\): error .*$`, "gm"));
    const sorted = [...told].sort((x, y) => +x[1] - +y[1] || +x[2] - +y[2] || (x[0] < y[0] ? -1 : 1));
    expect(sorted.map(([line]) => line)).toEqual(errors.map(error => `${file}.ts(${error}`));
  }
  expect(exitCode).toBe(1);
});
