// An import that is the body of a statement in a script merges with a global declaration of the same name.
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

const label = "error TS1344: A label is not allowed here.";
const misplaced = "error TS1232: An import declaration can only be used at the top level of a namespace or module.";
const missing = "error TS2307: Cannot find module './c' or its corresponding type declarations.";
const declarations = `declare const o: { nev(): never };
declare function nv(): never;
declare class C { static nev(): never }
declare namespace N { function nev(): never }
`;

// The errors are those of TypeScript 7.1. It looks for the module of the misplaced import and doesn't find c.ts: a file
// only resolves the import statements at its top level. The number is the column of `"./c"`.
test.concurrent.each([
  ["o", "o.nev()", 27],
  ["nv", "nv()", 28],
  ["C", "C.nev()", 27],
  ["N", "N.nev()", 27],
])("a call that never returns, of %s", async (name, call, column) => {
  using dir = tempDir("check-imports-merged-with-globals", {
    "a.d.ts": declarations,
    "b.ts": `label: import ${name} = require("./c");\n`,
    "c.ts": `export {};\nfunction f(): number {\n  ${call};\n}\n`,
    "tsconfig.json": JSON.stringify({ compilerOptions }),
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^\w\.(?:d\.)?ts\((\d+),(\d+)\): error .*$/gm);
  const sorted = [...told].sort((x, y) => +x[1] - +y[1] || +x[2] - +y[2] || (x[0] < y[0] ? -1 : 1));
  expect(sorted.map(([line]) => line)).toEqual([
    `b.ts(1,1): ${label}`,
    `b.ts(1,8): ${misplaced}`,
    `b.ts(1,${column}): ${missing}`,
  ]);
  expect(exitCode).toBe(1);
});
