// Nothing visits a JSDoc type on an assignment or a property. Its names are looked up where TypeScript's checker needs them: in a
// conditional type all of them, until one is the type parameter around it, and in a function's type only what's asked for.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  allowJs: true,
  checkJs: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
};

type Case = { name: string; text: string; errors: string[] };
// The errors are those of TypeScript 7.0.2.
const cases: Case[] = [
  {
    name: "a template that doesn't name the key",
    text: `/** @type {{ [K in string]: any extends infer U ? U : Nope }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,55): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: any; }'.",
    ],
  },
  {
    name: "a key constraint",
    text: `/** @type {{ [K in any extends infer U ? U : Nope]: any }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,46): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: any; [x: number]: any; [x: symbol]: any; }'.",
    ],
  },
  {
    name: "a template that names the key first",
    text: `/** @type {{ [K in string]: any extends infer U ? [U, K] : Nope }} */
exports.C = 1;
`,
    errors: ["a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: [any, string]; }'."],
  },
  {
    name: "a template that names the key last",
    text: `/** @type {{ [K in string]: any extends infer U ? [Nope, K] : Nope2 }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,52): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: [Nope, string]; }'.",
    ],
  },
  {
    name: "a function in the constraint",
    text: `/** @type {{ [K in any extends infer U ? U : (a: Nope) => number]: any }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,50): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: any; [x: number]: any; [x: symbol]: any; }'.",
    ],
  },
  {
    name: "a qualified name",
    text: `/** @type {{ [K in string]: any extends infer U ? U : NS.Nope }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,55): error TS2503: Cannot find namespace 'NS'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: any; }'.",
    ],
  },
  {
    name: "the type of a missing value",
    text: `/** @type {{ [K in string]: any extends infer U ? U : typeof nope }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,62): error TS2304: Cannot find name 'nope'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: any; }'.",
    ],
  },
  {
    name: "a conditional type in a conditional type",
    text: `/** @type {{ [K in string]: any extends infer U ? (any extends infer V ? V : Nope) : Nope2 }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,78): error TS2304: Cannot find name 'Nope'.",
      "a.js(1,86): error TS2304: Cannot find name 'Nope2'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: any; }'.",
    ],
  },
  {
    name: "no type parameter around it",
    text: `/** @type {any extends infer U ? U : Nope} */
exports.C = 1;
`,
    errors: [],
  },
  {
    name: "the second parameter of a method's type",
    text: `function F() {}
/** @type {(a: any, b: Nope) => any} */ F.prototype.m = x => x;
`,
    errors: [],
  },
  {
    name: "the constraint of a type parameter",
    text: `/** @type {<Q extends Nope>(a: any, b: Q) => any} */ exports.f = x => x;
`,
    errors: [],
  },
  {
    name: "both parameters are there",
    text: `function F() {}
/** @type {(a: any, b: Nope) => any} */ F.prototype.m = (a, b) => a;
`,
    errors: ["a.js(2,24): error TS2304: Cannot find name 'Nope'."],
  },
  {
    name: "an assignment that compares them",
    text: `/** @type {(a: any, b: Nope) => any} */ exports.f = x => x;
`,
    errors: ["a.js(1,24): error TS2304: Cannot find name 'Nope'."],
  },
];

test.concurrent.each(cases)("$name", async ({ text, errors }) => {
  using dir = tempDir("check-names-in-jsdoc-types", {
    "tsconfig.json": JSON.stringify({ compilerOptions, files: ["a.js"] }),
    "a.js": text,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).split("\n").filter(line => line.includes(": error TS"));
  expect(told).toEqual(errors);
  expect(exitCode).toBe(errors.length ? 1 : 0);
});
