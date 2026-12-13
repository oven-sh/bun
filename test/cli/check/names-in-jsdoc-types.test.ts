// Nothing visits a JSDoc type on an assignment or a property. Its names are looked up where TypeScript's checker needs them: in a
// conditional type all of them, until one is the type parameter around it, and in a function's type only what's asked for.
// The same goes for the type of a `@param` tag that no parameter has, if the function reads `arguments`.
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
  {
    name: "a typeof of something outside the function type",
    text: `const x = { y: 1 };
/** @type {<T>(a: any) => any extends infer U ? [typeof x, Nope] : Nope2} */
exports.C = 1;
`,
    errors: [
      "a.js(2,60): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,68): error TS2304: Cannot find name 'Nope2'.",
      "a.js(3,1): error TS2322: Type 'number' is not assignable to type '<T>(a: any) => [{ y: number; }, Nope]'.",
    ],
  },
  {
    name: "a typeof of a parameter of the function type",
    text: `const x = { y: 1 };
/** @type {<T>(a: any) => any extends infer U ? [typeof a, Nope] : Nope2} */
exports.C = 1;
`,
    errors: [
      "a.js(2,60): error TS2304: Cannot find name 'Nope'.",
      "a.js(3,1): error TS2322: Type 'number' is not assignable to type '<T>(a: any) => [any, Nope]'.",
    ],
  },
  {
    name: "a typeof of a parameter around the mapped type",
    text: `/** @type {<T>(a: any) => { [K in string]: any extends infer U ? [typeof a, Nope] : Nope2 }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,77): error TS2304: Cannot find name 'Nope'.",
      "a.js(1,85): error TS2304: Cannot find name 'Nope2'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '<T>(a: any) => { [x: string]: [any, Nope]; }'.",
    ],
  },
  {
    name: "a typeof of something outside two type parameters",
    text: `const x = { y: 1 };
/** @type {{ m<T, V>(a: any): any extends infer U ? [Nope, typeof x.y, Nope2] : Nope3 }} */
exports.C = 1;
`,
    errors: [
      "a.js(2,54): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,72): error TS2304: Cannot find name 'Nope2'.",
      "a.js(2,81): error TS2304: Cannot find name 'Nope3'.",
      "a.js(3,1): error TS2322: Type 'number' is not assignable to type '{ m<T, V>(a: any): [Nope, number, Nope2]; }'.",
    ],
  },
  {
    name: "a typeof of this",
    text: `/** @type {{ [K in string]: any extends infer U ? [typeof this, Nope] : Nope2 }} */
exports.C = 1;
`,
    errors: [
      "a.js(1,65): error TS2304: Cannot find name 'Nope'.",
      "a.js(2,1): error TS2322: Type 'number' is not assignable to type '{ [x: string]: [typeof globalThis, Nope]; }'.",
    ],
  },
  {
    name: "the last @param tag of a function that reads `arguments`",
    text: `/** @param {Array} args */
function generic() {
  return arguments;
}
/** @param {Nope} args */
function unknown() {
  return arguments;
}
/** @typedef {number[]} Numbers */
/** @param {Numbers} args */
function alias() {
  return arguments;
}
/** @param {readonly number[]} args */
function list() {
  return arguments;
}
/** @param {Nope} args */
function none() {}
`,
    errors: [
      "a.js(1,13): error TS2314: Generic type 'Array<T>' requires 1 type argument(s).",
      "a.js(5,13): error TS2304: Cannot find name 'Nope'.",
      "a.js(5,19): error TS8029: JSDoc '@param' tag has name 'args', but there is no parameter with that name. It would match 'arguments' if it had an array type.",
      "a.js(18,19): error TS8024: JSDoc '@param' tag has name 'args', but there is no parameter with that name.",
    ],
  },
  {
    name: "@see tags",
    text: `/** @see {module:a.b} */
exports.a = 1;
/** @see a. */
exports.b = 1;
/** @see {@link module:a.b} */
exports.c = 1;
/** @see https://example.com/a.b */
exports.d = 1;
/**
 * @see {a b}
 * @type {string}
 */
exports.e = 1;
`,
    errors: [
      "a.js(1,17): error TS1005: '}' expected.",
      "a.js(3,12): error TS1003: Identifier expected.",
      "a.js(10,12): error TS1005: '}' expected.",
      "a.js(13,1): error TS2322: Type 'number' is not assignable to type 'string'.",
    ],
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
