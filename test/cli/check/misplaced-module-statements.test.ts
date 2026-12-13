// Imports and exports that are the body of a statement don't make a file a module, and the file doesn't resolve their
// modules. A module declaration or an `export as namespace` there isn't a statement of the file either.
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

/** What `bun check` reports for the files, by file and position, and its exit code. */
async function check(files: Record<string, string>, tsconfig: object) {
  using dir = tempDir("check-misplaced-module-statements", { ...files, "tsconfig.json": JSON.stringify(tsconfig) });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = [...(stdout + stderr).matchAll(/^(\w\.(?:d\.)?ts)\((\d+),(\d+)\): error .*$/gm)];
  told.sort((x, y) => (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : +x[2] - +y[2] || +x[3] - +y[3] || (x[0] < y[0] ? -1 : 1)));
  return { errors: told.map(([line]) => line), exitCode };
}

const missing = (name: string) => `error TS2307: Cannot find module '${name}' or its corresponding type declarations.`;
const statement = "error TS1036: Statements are not allowed in ambient contexts.";
const ambientModule = "error TS1234: An ambient module declaration is only allowed at the top level in a file.";
const assigned = "c.ts(3,7): error TS2322: Type 'number' is not assignable to type 'string'.";

// Only b.ts is a root, so the error in c.ts is reported if b.ts resolves `./c`, or `pkg`, which is c.ts too. A file
// resolves the modules of its own statements, and of the statements of an ambient module that is its own statement.
// The errors are those of TypeScript 7.1.1.
test.concurrent.each<[string, string, string[]]>([
  [
    "a label, import",
    'label: import c from "./c";',
    [`b.ts(1,1): ${label}`, `b.ts(1,8): ${imported}`, `b.ts(1,22): ${missing("./c")}`],
  ],
  [
    "a label, import =",
    'label: import c = require("./c");',
    [`b.ts(1,1): ${label}`, `b.ts(1,8): ${imported}`, `b.ts(1,27): ${missing("./c")}`],
  ],
  [
    "a label, export *",
    'label: export * from "./c";',
    [`b.ts(1,1): ${label}`, `b.ts(1,8): ${exported}`, `b.ts(1,22): ${missing("./c")}`],
  ],
  ["a label, import without a clause", 'label: import "./c";', [`b.ts(1,1): ${label}`, `b.ts(1,8): ${imported}`]],
  [
    "two labels",
    'one: two: import type { c } from "./c";',
    [`b.ts(1,6): ${label}`, `b.ts(1,11): ${imported}`, `b.ts(1,34): ${missing("./c")}`],
  ],
  ["if", 'if (1) import * as c from "./c";', [`b.ts(1,8): ${imported}`, `b.ts(1,27): ${missing("./c")}`]],
  ["else", 'if (1) {} else import { c } from "./c";', [`b.ts(1,16): ${imported}`, `b.ts(1,34): ${missing("./c")}`]],
  ["while", 'while (0) export { c } from "./c";', [`b.ts(1,11): ${exported}`, `b.ts(1,29): ${missing("./c")}`]],
  ["do", 'do export * as c from "./c"; while (0);', [`b.ts(1,4): ${exported}`, `b.ts(1,23): ${missing("./c")}`]],
  ["for", 'for (;;) import c from "./c";', [`b.ts(1,10): ${imported}`, `b.ts(1,24): ${missing("./c")}`]],
  ["with", 'with ({}) import type c from "./c";', [`b.ts(1,1): ${strictWith}`, `b.ts(1,1): ${unsupportedWith}`]],
  ["a block", '{ import c from "./c"; }', [`b.ts(1,3): ${imported}`, `b.ts(1,17): ${missing("./c")}`]],
  [
    "a label in a module",
    'export {};\nlabel: import c from "./c";',
    [`b.ts(2,1): ${label}`, `b.ts(2,8): ${imported}`, `b.ts(2,22): ${missing("./c")}`],
  ],
  [
    "a label in an ambient module",
    'declare module "m" {\n  label: import { c } from "pkg";\n}',
    [`b.ts(2,3): ${statement}`, `b.ts(2,3): ${label}`, `b.ts(2,10): ${imported}`],
  ],
  [
    "if in an ambient module",
    'declare module "m" {\n  if (1) export * from "pkg";\n}',
    [`b.ts(2,3): ${statement}`, `b.ts(2,10): ${exported}`],
  ],
  [
    "an ambient module after a label",
    'label: declare module "m" {\n  import { c } from "pkg";\n}',
    [`b.ts(1,1): ${label}`, `b.ts(1,8): ${ambientModule}`, `b.ts(2,21): ${missing("pkg")}`],
  ],
  ["a statement of the file", 'import c from "./c";\nc;', [assigned]],
  [
    "a statement of an ambient module",
    'declare module "m" {\n  import { c } from "pkg";\n  export { c };\n}',
    [assigned],
  ],
])("the module of %s", async (_, text, errors) => {
  const files = { "b.ts": text + "\n", "c.ts": "export default 1;\nexport const c = 1;\nconst wrong: string = 1;\n" };
  const options = { ...compilerOptions, paths: { pkg: ["./c.ts"] } };
  expect(await check(files, { compilerOptions: options, files: ["b.ts"] })).toEqual({ errors, exitCode: 1 });
});

const css = 'declare module "*.css" { const x: string; export default x; }';
const augmentation = "error TS2664: Invalid module name in augmentation, module '*.css' cannot be found.";
const noName = "c.ts(2,1): error TS2304: Cannot find name 'U'.";
const umdGlobal =
  "c.ts(2,1): error TS2686: 'U' refers to a UMD global, but the current file is a module. Consider adding an import instead.";

// In a module, only a statement of the file augments another module or declares a global with `export as namespace`.
// After a label or an `if`, the ambient module declares the pattern `*.css` itself, which c.ts then finds, and nothing
// declares `U`. The errors are those of TypeScript 7.1.1. `skipLibCheck` leaves out those in b.d.ts.
test.concurrent.each<[string, Record<string, string>, string[]]>([
  [
    "a pattern ambient module after a label",
    { "b.ts": `export {};\nlabel: ${css}\n`, "c.ts": 'import x from "a.css";\nx;\n' },
    [`b.ts(2,1): ${label}`, `b.ts(2,8): ${ambientModule}`],
  ],
  [
    "a pattern ambient module after if",
    { "b.ts": `export {};\nif (1) ${css}\n`, "c.ts": 'import x from "a.css";\nx;\n' },
    [`b.ts(2,8): ${ambientModule}`],
  ],
  [
    "a pattern ambient module after while",
    { "b.ts": `export {};\nwhile (0) ${css}\n`, "c.ts": 'import x from "a.css";\nx;\n' },
    [`b.ts(2,11): ${ambientModule}`],
  ],
  [
    "a pattern ambient module that is a statement of the file",
    { "b.ts": `export {};\n${css}\n`, "c.ts": 'import x from "a.css";\nx;\n' },
    [`b.ts(2,16): ${augmentation}`, `c.ts(1,15): ${missing("a.css")}`],
  ],
  [
    "export as namespace after a label",
    { "b.d.ts": "export {};\nlabel: export as namespace U;\n", "c.ts": "export {};\nU;\n" },
    [noName],
  ],
  [
    "export as namespace after if",
    { "b.d.ts": "export {};\nif (1) export as namespace U;\n", "c.ts": "export {};\nU;\n" },
    [noName],
  ],
  [
    "export as namespace after do",
    { "b.d.ts": "export {};\ndo export as namespace U; while (0);\n", "c.ts": "export {};\nU;\n" },
    [noName],
  ],
  [
    "export as namespace that is a statement of the file",
    { "b.d.ts": "export {};\nexport as namespace U;\n", "c.ts": "export {};\nU;\n" },
    [umdGlobal],
  ],
])("%s", async (_, files, errors) => {
  expect(await check(files, { compilerOptions })).toEqual({ errors, exitCode: 1 });
});
