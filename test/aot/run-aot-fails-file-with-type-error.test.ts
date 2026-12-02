import { expect } from "bun:test";
import { bunExe, tempDir } from "harness";
import { join } from "node:path";
import { run as runCommand } from "./harness/run";
import { test } from "./supported";

const files = {
  "tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      target: "ESNext",
      module: "Preserve",
      noEmit: true,
      typeRoots: [join(import.meta.dir, "..", "..", "packages")],
      types: ["bun-types", "bun-types/test-globals"],
    },
  }),
  "shared.ts": `export const one: number = 1;`,
  "mistyped.ts": `export const two: number = "two";`,
  "broken.ts": `import { nothing } from "./nowhere"; export const two = nothing;`,
  "a-fine.test.ts": `import { one } from "./shared"; test("a fine test", () => { expect(one).toBe(1); });`,
  "b-wrong.test.ts": `import { nothing } from "./nowhere"; test("never run, its own error", () => { expect(nothing).toBe(1); });`,
  "c-imports-wrong.test.ts": `import { two } from "./broken"; test("never run, an imported error", () => { expect(two).toBe(2); });`,
  "d-fine.test.ts": `export {}; function double(n: number): number { return n * 2; } test("another fine test", () => { expect(double(2)).toBe(4); });`,
};

// A file that is missing at the build may be written by the run, so such a run is built to load any code, which takes thirty times as long. A package that is
// missing opens nothing. One case has the file. Where a test file that fails at its load is only the scene, it is the package.
const withMissingPackage = Object.fromEntries(
  Object.entries(files).map(([path, text]) => [path, text.replace(`"./nowhere"`, `"nowhere"`)]),
);

const passed = (said: string) => [...said.matchAll(/^\(pass\) (.*?)(?: \[.*\])?$/gm)].map(match => match[1]).sort();
const ran = (said: string) => [...said.matchAll(/^\((?:pass|fail)\) .*$/gm)].map(match => match[0]);
/** `error: TS2322: ..` and under it `    at <path>:<line>:<column>` */
const reported = (kind: "error" | "warn", said: string) =>
  [...said.matchAll(new RegExp(`^${kind}: (TS\\d+): .*\\n +at .*[\\\\/]([^\\\\/\\n]+)$`, "gm"))]
    .map(match => `${match[2]} ${match[1]}`)
    .sort();
const errors = (said: string) => reported("error", said);

async function run(dir: string, ...args: string[]) {
  const { stdout, stderr, exitCode } = await runCommand([bunExe(), "test", "--aot", ...args], dir);
  return { said: stdout + stderr, exitCode };
}

// Plain `bun test` checks no types, so a type error stops nothing: it is printed as a warning.
test("a type error is a warning, and the test files that reach it run", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", {
    "tsconfig.json": files["tsconfig.json"],
    "shared.ts": files["shared.ts"],
    "mistyped.ts": files["mistyped.ts"],
    "a-fine.test.ts": files["a-fine.test.ts"],
    "b-mistyped.test.ts": `export {}; const n: number = "text"; test("its own error", () => { expect(String(n)).toBe("text"); });`,
    "c-imports-mistyped.test.ts": `import { two } from "./mistyped"; test("an imported error", () => { expect(String(two)).toBe("two"); });`,
  });
  const { said, exitCode } = await run(String(dir));
  expect(errors(said)).toEqual([]);
  expect(reported("warn", said)).toEqual(["b-mistyped.test.ts:1:18 TS2322", "mistyped.ts:1:14 TS2322"]);
  expect(passed(said)).toEqual(["a fine test", "an imported error", "its own error"]);
  expect(exitCode).toBe(0);
});

test("a type error in a preload is a warning", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", files);
  const { said, exitCode } = await run(String(dir), "--preload", "./mistyped.ts", "a-fine", "d-fine");
  expect(reported("warn", said)).toEqual(["mistyped.ts:1:14 TS2322"]);
  expect(passed(said)).toEqual(["a fine test", "another fine test"]);
  expect(exitCode).toBe(0);
});

// An object literal of a JavaScript file has the names that are written in it. A name that the file stores beside its
// module.exports is there when the program runs, and what a JavaScript file reads is not checked. tsc gives each literal
// of a union the names of the others, so a name of the other literal is no mistake where one literal is left.
test("a name that the literal of a JavaScript file lacks is a warning where TypeScript uses it", async () => {
  const { compilerOptions } = JSON.parse(files["tsconfig.json"]);
  using dir = tempDir("run-aot-fails-file-with-type-error", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, allowJs: true } }),
    "settings.cjs": `module.exports = { port: 1 };\nmodule.exports.ports = [1];\n`,
    "reader.js": `import settings from "./settings.cjs";\nexport const absent = settings.absent;\n`,
    "choices.js": `export const choice = Date.now() > 0 ? { low: 1 } : { high: 2 };\n`,
    "a-reads.test.ts": `import settings from "./settings.cjs";
import { absent } from "./reader.js";
import { choice } from "./choices.js";
test("reads the literal", () => {
  expect([settings.port, settings.ports.length, absent]).toEqual([1, 1, undefined]);
  expect(settings.absent).toBeUndefined();
  expect("low" in choice ? choice.high : choice.low).toBeUndefined();
});
`,
  });
  const { said, exitCode } = await run(String(dir));
  expect(errors(said)).toEqual([]);
  expect(reported("warn", said)).toEqual(["a-reads.test.ts:6:19 TS2339"]);
  expect(passed(said)).toEqual(["reads the literal"]);
  expect(exitCode).toBe(0);
});

// A test file whose import names nothing fails when it is loaded, with the message of `bun test`, and the others run.
test("an import that does not resolve fails the test files that reach it, and the others run", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", files);
  const { said, exitCode } = await run(String(dir));
  expect(errors(said)).toEqual([]);
  expect(said.split("Cannot find module './nowhere' from").length - 1).toBe(2);
  expect(said).toContain("(pass) a fine test");
  expect(said).toContain("(pass) another fine test");
  expect(ran(said).join("\n")).not.toContain("never run");
  expect(said).toMatch(/\b2 pass\b/);
  expect(said).toMatch(/\b2 fail\b/);
  expect(said).toContain("Ran 4 tests across 4 files");
  expect(exitCode).toBe(1);
});

test("--bail counts such a file", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", withMissingPackage);
  const { said, exitCode } = await run(String(dir), "--bail");
  expect(said).toContain("Bailed out after 1 failure");
  expect(said.split("Cannot find package 'nowhere' from").length - 1).toBe(1);
  expect(exitCode).toBe(1);
});

test("where every test file reaches such an error each fails by itself", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", withMissingPackage);
  const { said, exitCode } = await run(String(dir), "b-wrong", "c-imports-wrong");
  expect(errors(said)).toEqual([]);
  expect(said.split("Cannot find package 'nowhere' from").length - 1).toBe(2);
  expect(said).toMatch(/\b0 pass\b/);
  expect(said).toMatch(/\b2 fail\b/);
  expect(exitCode).toBe(1);
});

test("such an error in a preload fails every file, as in bun test", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", withMissingPackage);
  const { said, exitCode } = await run(String(dir), "--preload", "./broken.ts", "a-fine", "d-fine");
  expect(errors(said)).toEqual([]);
  expect(said).toContain("Cannot find package 'nowhere' from");
  expect(said).not.toContain("(pass)");
  expect(exitCode).toBe(1);
});

test("what only a refused test file imports is still declared for the others", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", {
    "tsconfig.json": files["tsconfig.json"],
    "global.ts": `export {}; declare global { var added: number | undefined; interface Settings { depth?: number } }`,
    "shape.ts": `export interface Shape { side: number }\nexport const square: Shape = { side: 2 };`,
    "wider.ts": `declare module "./shape" { interface Shape { label?: string } }\nexport {};`,
    "1-wrong.test.ts": `import "./global"; import "./wider"; import { n } from "nowhere"; test("never run", () => { expect(n).toBe(1); });`,
    "2-global.test.ts": `export {}; test("a global variable", () => { expect(typeof added).toBe("undefined"); });`,
    "3-interface.test.ts": `export {}; const settings: Settings = {}; test("a global interface", () => { expect(settings.depth).toBeUndefined(); });`,
    "4-module.test.ts": `import { square } from "./shape"; test("a member added to a module's interface", () => { expect(square.label).toBeUndefined(); });`,
  });
  const { said, exitCode } = await run(String(dir));
  expect(reported("warn", said).filter(it => !it.startsWith("1-wrong"))).toEqual([]);
  expect(passed(said)).toEqual(["a global interface", "a global variable", "a member added to a module's interface"]);
  expect(said).toContain("Cannot find package 'nowhere' from");
  expect(exitCode).toBe(1);
});

test("refusing one test file after another does not refuse a third", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", {
    "tsconfig.json": files["tsconfig.json"],
    "first.ts": `export {}; declare global { var first: number | undefined; }`,
    "second.ts": `export {}; declare global { var second: number | undefined; }`,
    "1-wrong.test.ts": `import "./first"; import { n } from "nowhere"; test("never run", () => { expect(n).toBe(1); });`,
    "2-uses-first.test.ts": `import "./second"; test("uses the first", () => { expect(typeof first).toBe("undefined"); });`,
    "3-uses-second.test.ts": `export {}; test("uses the second", () => { expect(typeof second).toBe("undefined"); });`,
  });
  const { said } = await run(String(dir));
  expect(reported("warn", said).filter(it => !it.startsWith("1-wrong"))).toEqual([]);
  expect(passed(said)).toEqual(["uses the first", "uses the second"]);
});

test("a syntax error fails the test files that reach it, and the others run", async () => {
  using dir = tempDir("run-aot-fails-file-with-type-error", {
    "tsconfig.json": files["tsconfig.json"],
    "broken.ts": `export const two = ;\n`,
    "a-fine.test.ts": `test("a fine test", () => { expect(1).toBe(1); });`,
    "b-wrong.test.ts": `export const n = ;\ntest("never run, its own error", () => { expect(1).toBe(1); });`,
    "c-imports-wrong.test.ts": `import { two } from "./broken"; test("never run, an imported error", () => { expect(two).toBe(2); });`,
    "d-fine.test.ts": `test("another fine test", () => { expect(2).toBe(2); });`,
  });
  const { said, exitCode } = await run(String(dir));
  expect(passed(said)).toEqual(["a fine test", "another fine test"]);
  expect(ran(said).join("\n")).not.toContain("never run");
  // Both fail when they load, with the words of `bun test`: the test file with a mistake of its own, and the one that imports a file with a mistake.
  expect(said.split("error: Unexpected ;").length - 1).toBe(2);
  expect(exitCode).toBe(1);
});
