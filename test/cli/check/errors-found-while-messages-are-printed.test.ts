// The types in a message are inferred while it's printed. TypeScript doesn't report the errors that it finds two messages deep, but
// some of those expressions and parameters are checked again later. `bun check` didn't check these again.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

// The errors are those of TypeScript 7.1. It prints the message of TS2339 when the file has been checked, so nothing
// here is two messages deep any more. 7.0.2 prints it where the property is read: every case also has TS7023 for the
// function around the access, the rest parameter has no TS7019, and the last case has no TS2683.
test.concurrent.each([
  [
    "what a function returns that is an argument",
    "main.ts",
    `export const table = {
  width(columns: number) {
    return this.cell + this.border;
  },
  rows() {
    return map(function () {
      return this;
    });
  },
  columns() {
    return call(function () {
      return this;
    });
  },
};
declare function map<T>(callback: () => T): T[];
declare function call(callback: () => void): void;
`,
    ["3,17 TS2339", "3,29 TS2339", "7,14 TS2683", "12,14 TS2683"],
  ],
  [
    "what a function returns that is an argument in JavaScript",
    "main.js",
    `/** @template T @param {() => T} callback @returns {T[]} */
const map = callback => [callback()];
export const table = {
  width(columns) {
    return this.cell + this.border;
  },
  rows() {
    return map(function () {
      return this;
    });
  },
};
`,
    ["4,9 TS7006", "5,17 TS2339", "5,29 TS2339", "9,14 TS2683"],
  ],
  [
    "a parameter that a call in JavaScript has no argument for",
    "main.js",
    `var shape = {};
shape.area = function (unit) {
  return this.width * round();
};
shape[Symbol.for("area")] = function () {};
function round(digits) {}
`,
    ["2,24 TS7006", "3,15 TS2339", "3,23 TS2363", "5,1 TS7053", "6,16 TS7006"],
  ],
  [
    "a rest parameter that a call in JavaScript has no argument for",
    "main.js",
    `var shape = {};
shape.area = function (unit) {
  return this.width + round();
};
shape[Symbol.for("area")] = function () {};
function round(...digits) {}
`,
    ["2,24 TS7006", "3,15 TS2339", "5,1 TS7053", "6,16 TS7019"],
  ],
  [
    "what a function returns that is the argument of an untyped call, or is called",
    "main.ts",
    `export const table = {
  width(columns: number) {
    return this.cell + this.border;
  },
  rows() {
    return untyped(function () {
      return this;
    } as () => any);
  },
  columns() {
    return (function () {
      return this;
    } as () => any)();
  },
};
declare const untyped: any;
`,
    ["3,17 TS2339", "3,29 TS2339", "7,14 TS2683", "12,14 TS2683"],
  ],
] as [string, string, string, string[]][])("%s", async (_, name, source, expected) => {
  using dir = tempDir("check-errors-found-while-printing", {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, allowJs: true, checkJs: true, lib: ["esnext"], types: [] },
      files: [name],
    }),
    [name]: source,
  });
  const { stdout, stderr } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const errors = (stdout + stderr).matchAll(/^main\.[jt]s\((\d+,\d+)\): error (TS\d+)/gm);
  expect([...errors].map(([, at, code]) => `${at} ${code}`)).toEqual(expected);
});
