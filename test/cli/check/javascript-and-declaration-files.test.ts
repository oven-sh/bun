// JavaScript files and declaration files: signatures and casts made from JSDoc tags, properties assigned in constructors,
// CommonJS files that require themselves, globals of modules, and names in augmentations and in merged namespaces.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  checkJs: true,
  target: "esnext",
  module: "preserve",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
};

// The errors are those of TypeScript 7.1.
test.concurrent.each<[string, Record<string, unknown>, Record<string, string>, string[]]>([
  [
    "a module's global in declaration files",
    { skipLibCheck: false },
    {
      "lib.d.ts": `export as namespace Lib;
export class A {}
export class B extends Lib.A {}
export let c: typeof Lib;
export let d: Lib.A;
`,
      "other.d.ts": `export class C extends Lib.A {}
`,
      "main.js": `export {};
`,
    },
    ["lib.d.ts(3,24) TS2686", "lib.d.ts(4,22) TS2686", "other.d.ts(1,24) TS2686"],
  ],
  [
    "rest parameters of callbacks and overloads",
    {},
    {
      "main.js": `/**
 * @callback First
 * @param {...number[]} x
 * @param {number} y
 */
/**
 * @callback Optional
 * @param {...number[]} [y]
 */
/**
 * @callback Last
 * @param {number} x
 * @param {...number[]} y
 */
/**
 * @overload
 * @param {...number[]} x
 * @param {number} y
 * @returns {void}
 */
/** @param {...any} x */
export function f(...x) {}
`,
    },
    ["main.js(3,4) TS1014", "main.js(8,4) TS1047", "main.js(8,4) TS2370", "main.js(17,4) TS1014"],
  ],
  [
    "what a callback that is never used returns",
    {},
    {
      "main.js": `/**
 * @callback Unused
 * @returns {Missing=}
 */
/**
 * @callback AlsoUnused
 * @returns {...Missing}
 */
/**
 * @callback Checked
 * @returns {Missing}
 */
/**
 * @callback Used
 * @returns {Array=}
 */
/** @type {Used} */
export let used = () => 1;
`,
    },
    ["main.js(11,14) TS2304", "main.js(15,14) TS2314", "main.js(18,25) TS2322"],
  ],
  [
    "a parameter of a const assertion",
    {},
    {
      "main.js": `/** @param {number} n */
function take(n) {}
take(/** @type {const} */ ([1]));
/** @type {string[]} */
export const list = [/** @type {const} */ (["a"]), /** @type {const} */ ((["a"])), ((/** @type {const} */ ([])))];
/** @type {{ a: string }} */
export const object = { a: /** @type {const} */ ({ b: 1 }) };
`,
    },
    [
      "main.js(3,27) TS2345",
      "main.js(5,43) TS2322",
      "main.js(5,73) TS2322",
      "main.js(5,107) TS2322",
      "main.js(7,25) TS2322",
    ],
  ],
  [
    "properties of a class with an index signature",
    {},
    {
      "main.js": `import { Base } from "./base";
export class A extends Array { constructor() { super(); this.a = null; this.b = undefined; } }
export class B extends Base {
  constructor() { super(); this.a = null; this.b = "b"; this.c = 1; this[1] = "d"; this["e"] = "f"; }
  m() { this.g = "h"; }
}
export class C extends Uint8Array { constructor() { super(1); this.a = undefined; } }
`,
      "base.ts": `export class Base { [name: string]: number | (() => void); }
`,
    },
    [
      "main.js(2,57) TS7008",
      "main.js(2,72) TS7008",
      "main.js(4,28) TS7008",
      "main.js(4,43) TS2411",
      "main.js(4,69) TS2411",
      "main.js(4,84) TS2411",
      "main.js(5,9) TS2411",
      "main.js(7,63) TS7008",
    ],
  ],
  // TypeScript 7.0.2 reports TS7008 only in `C`: there the error needs something that reads the type of the property,
  // and under `exactOptionalPropertyTypes` an assignment of `undefined` does. 7.1 asks for the type of every property
  // that a constructor declares.
  [
    "null and undefined assigned under exactOptionalPropertyTypes",
    { exactOptionalPropertyTypes: true },
    {
      "main.js": `import { Base } from "./base";
class A { constructor() { this.a = null; this.b = []; this.c = 1; } }
class B extends Base { constructor() { super(); this.a = null; } }
class C { constructor() { this.a = undefined; } }
`,
      "base.ts": `export class Base {}
interface Q { a?: number }
declare const q: Q;
declare const u: number | undefined;
q.a = u;
q.a = undefined;
q.a = 1;
`,
    },
    [
      "base.ts(5,1) TS2412",
      "base.ts(6,1) TS2412",
      "main.js(2,27) TS7008",
      "main.js(2,42) TS7008",
      "main.js(3,49) TS7008",
      "main.js(4,27) TS7008",
    ],
  ],
  [
    "names of an augmentation that can't merge with the module's",
    {},
    {
      "main.js": `export {};
`,
      "lib.ts": `export const key: unique symbol = Symbol();
export interface Options { mode?: typeof key }
export const other = "s";
`,
      "a.ts": `import "./lib";
declare module "./lib" {
  const key: unique symbol;
  interface Options { mode?: typeof key }
  function other(): void;
  let kind: typeof other;
  namespace N { let kind: typeof other; }
}
`,
      "b.ts": `import { kind, N } from "./lib";
export const s: string = kind;
export const t: string = N.kind;
`,
    },
    [
      "a.ts(3,9) TS2451",
      "a.ts(4,23) TS2717",
      "a.ts(5,12) TS2451",
      "b.ts(2,14) TS2322",
      "b.ts(3,14) TS2322",
      "lib.ts(1,14) TS2451",
      "lib.ts(3,14) TS2451",
    ],
  ],
  // An expression reads the constant of its own block, also from a namespace inside. The initializer of an enum member
  // reads the constant that the merged namespace exports, which is the other file's.
  [
    "names of a namespace that can't merge with another script's",
    {},
    {
      "a.ts": `namespace Outer { export const other = 2; }
`,
      "b.ts": `namespace Outer {
  export const other = 1;
  export const own: 1 = other;
  export enum E { A = other }
  export namespace N { export const own: 1 = other; export enum F { A = other } }
}
const a: 2 = Outer.E.A;
const b: 2 = Outer.N.F.A;
const c: 1 = Outer.E.A;
`,
    },
    ["a.ts(1,32) TS2451", "b.ts(2,16) TS2451", "b.ts(9,7) TS2322"],
  ],
  [
    "names that an augmentation finds in the module",
    {},
    {
      "main.js": `export {};
`,
      "lib.ts": `export function value() { return 1; }
export namespace N { export function f() { return 1; } }
export class K {}
`,
      "a.ts": `import * as value from "./lib";
declare module "./lib" { interface K { a: ReturnType<typeof value>; } }
export const a: string = new value.K().a;
`,
      "b.ts": `import "./lib";
function f() { return "s"; }
declare module "./lib" { namespace N { let g: ReturnType<typeof f>; } }
f();
`,
      "c.ts": `import { N } from "./lib";
export const c: boolean = N.g;
`,
      "d.ts": `const other = "s";
declare global { namespace G { let g: typeof other; } }
export { other };
`,
    },
    ["a.ts(3,14) TS2322", "c.ts(2,14) TS2322"],
  ],
  // TypeScript 7.0.2 reports TS7012 for the `@overload` of `twice`, which has no `@returns`. 7.1 reports TS7010.
  [
    "overloads beside another declaration of the name",
    {},
    {
      "main.js": `/** @overload */
export function twice() {}
export function twice() {}
/**
 * @overload
 * @param {string} x
 * @returns {number}
 */
/** @param {any} x */
function bound(x) { return x; }
const bound = 1;
export {};
`,
    },
    [
      "main.js(1,6) TS7010",
      "main.js(2,17) TS2323",
      "main.js(2,17) TS2393",
      "main.js(3,17) TS2323",
      "main.js(3,17) TS2393",
      "main.js(10,10) TS2300",
      "main.js(11,7) TS2300",
    ],
  ],
  [
    "an unused function with overloads",
    { noUnusedLocals: true },
    {
      "main.js": `/**
 * @overload
 * @param {string} x
 * @returns {number}
 */
/**
 * @overload
 * @param {number} x
 * @returns {string}
 */
/** @param {any} x */
function unused(x) { return x; }
export class A {
  /**
   * @overload
   * @param {string} x
   * @returns {number}
   */
  /** @param {any} x */
  #m(x) { return x; }
}
`,
    },
    ["main.js(12,10) TS6133", "main.js(20,3) TS6133"],
  ],
  [
    "overloads that are and aren't exported",
    {},
    {
      "main.js": `var both = 1;
/**
 * @overload
 * @returns {number}
 */
export function both() { return 1; }
`,
    },
    ["main.js(1,5) TS2395", "main.js(6,17) TS2395"],
  ],
  // TypeScript 7.0.2 reports TS7012 for the `@overload` of `n`, which has no `@returns`. 7.1 reports TS7010.
  [
    "overloads that a class and its implementation don't go with",
    {},
    {
      "main.js": `/**
 * @overload
 * @param {string} x
 * @returns {boolean}
 */
/**
 * @param {number} x
 * @returns {number}
 */
function f(x) { return x; }
class f {}
export class A {
  /**
   * @overload
   * @param {string} x
   * @returns {boolean}
   */
  /**
   * @param {number} x
   * @returns {number}
   */
  m(x) { return x; }
  /** @overload */
  n() {}
  /** @overload */
  /** @param {any} x */
  constructor(x) {}
}
`,
    },
    [
      "main.js(2,5) TS2394",
      "main.js(10,10) TS2814",
      "main.js(11,7) TS2813",
      "main.js(14,7) TS2394",
      "main.js(23,8) TS7010",
      "main.js(25,8) TS2394",
    ],
  ],
  [
    "a name that isn't found beside an alias of the same file",
    {},
    {
      "main.js": `const { a } = require("./main");
module.exports = { b: missing };
`,
    },
    ["main.js(1,9) TS2303", "main.js(1,9) TS2305", "main.js(2,1) TS7022", "main.js(2,23) TS2304"],
  ],
  [
    "the same in a call",
    {},
    {
      "main.js": `module.exports = { b: missing.m(1), c: missing() };
const { b: a } = require("./main");
`,
    },
    ["main.js(1,23) TS2304", "main.js(1,40) TS2304"],
  ],
  [
    "a name that isn't found and other exports",
    {},
    {
      "main.js": `exports.first = function () {};
module.exports = { missing };
const { a } = require("./main");
module.exports.second = 1;
`,
    },
    [
      "main.js(2,1) TS2309",
      "main.js(2,1) TS7022",
      "main.js(2,20) TS18004",
      "main.js(3,9) TS2303",
      "main.js(3,9) TS2305",
    ],
  ],
  [
    "the same in a type annotation",
    {},
    {
      "main.js": `/** @type {typeof missing} */
const a = {};
module.exports.b = a.c;
`,
    },
    ["main.js(1,19) TS2304"],
  ],
  [
    "types of aliased exports",
    {},
    {
      "main.js": `const config = { a: 1 };
/** @type {import("./missing").Config} */
module.exports = config;
`,
      "other.js": `const { a } = require("./main");
/** @type {import("./missing").A} */
exports.a = a;
/** @type {import("./missing").B} */
exports.b = Math.PI;
/** @type {import("./missing").C} */
exports.c = class {};
/** @type {import("./missing").D} */
exports.d = 1;
/** @type {import("./missing").E[]} */
exports.e = (a);
`,
    },
    ["other.js(8,19) TS2307", "other.js(10,19) TS2307", "other.js(11,1) TS2322"],
  ],
  // `checkJSSyntax` of a class expression. `export` is a modifier of JavaScript.
  [
    "modifiers behind the decorator of a class expression",
    {},
    {
      "main.js": `/** @type {any} */ var f;
export {};
const a = @f declare class extends (await) {};
const b = @f abstract class {};
const c = @f export declare class {};
const d = @f export class {};
`,
    },
    ["main.js(3,14) TS8009", "main.js(4,14) TS8009", "main.js(5,21) TS8009"],
  ],
  [
    "the same in a file that isn't checked",
    { checkJs: false, allowJs: true },
    {
      "main.js": `/** @type {any} */ var f;
export {};
const a = @f declare class extends (await) {};
const b = @f abstract class {};
const c = @f export declare class {};
const d = @f export class {};
`,
    },
    ["main.js(3,14) TS8009", "main.js(4,14) TS8009", "main.js(5,21) TS8009"],
  ],
  [
    "such a modifier in a statement that is parsed again",
    {},
    {
      "main.js": `/** @type {any} */ var f;
export {};
const a = [@f declare class {}, await f, (await)];
`,
    },
    ["main.js(3,15) TS8009", "main.js(3,48) TS1109"],
  ],
  // No `declare` or `export` here, so the parser that doesn't recover reads the file.
  [
    "modifiers of TypeScript behind the decorator of a class expression, without one that changes the parse",
    { checkJs: false, allowJs: true },
    {
      "main.js": `/** @type {any} */ var f;
export {};
const a = @f abstract class {};
const b = @f public class {};
const c = @f readonly class {};
const d = @f static class {};
const e = @f class {};
`,
    },
    ["main.js(3,14) TS8009", "main.js(4,14) TS8009", "main.js(5,14) TS8009"],
  ],
  // A JSON file has no errors of JavaScript files, and no list of statements.
  [
    "such a class in a JSON file",
    { resolveJsonModule: true },
    {
      "main.ts": `import a from "./a.json";\nimport b from "./b.json";\nexport const v = [a, b];\n`,
      "a.json": `{ "a": @f export class { [await] = 1 } }\n`,
      "b.json": `[@f abstract class {}, @f declare class {}, @f public class {}]\n`,
    },
    ["a.json(1,8) TS1328", "b.json(1,2) TS1328", "b.json(1,24) TS1328", "b.json(1,45) TS1328"],
  ],
  // The lists around a JSDoc comment stay open in it.
  [
    "such a class in a JSDoc type in the body of a function",
    {},
    {
      "globals.d.ts": `declare const f: any;\n`,
      "main.js": `export {};
function g() {
  /** @type {{ [@f export class { [await] = 1 }]: 1 }} */
  var x1;
}
`,
    },
    ["main.js(3,16) TS1170", "main.js(3,16) TS2464", "main.js(3,20) TS1184", "main.js(3,36) TS2304"],
  ],
  // What an importer reads from a file that isn't checked.
  [
    "the type of such a class in files that aren't checked",
    { checkJs: false, allowJs: true },
    {
      "globals.d.ts": `declare const d: any;
declare function await(x: any): new () => { x: boolean };
declare const f: Promise<new () => { x: number }>;
`,
      "a.js": `export function g(c = @d export class extends (await (f)) {}) { return c; }\n`,
      "b.ts": `// @ts-nocheck\nexport const C = @d declare class extends (await (f)) {};\n`,
      "c.d.ts": `export const D = @d export class extends (await (f)) {};\n`,
      "main.ts": `import { g } from "./a.js";
import { C } from "./b";
import { D } from "./c";
export const s: [number, boolean, number] = [new (g())().x, new C().x, new D().x];
export const t: [boolean, number, boolean] = [new (g())().x, new C().x, new D().x];
`,
    },
    ["main.ts(5,47) TS2322", "main.ts(5,62) TS2322", "main.ts(5,73) TS2322"],
  ],
  [
    "the type of a class declaration with export or declare in files that aren't checked",
    {},
    {
      "globals.d.ts": `declare function await(x: any): new () => { x: boolean };
declare const f: Promise<new () => { x: number }>;
`,
      "a.d.ts": `export declare class C extends (await (f)) {}\n`,
      "b.ts": `// @ts-nocheck\ndeclare class D extends (await (f)) {}\nexport { D };\n`,
      "main.ts": `import { C } from "./a";
import { D } from "./b";
export const s: [number, boolean] = [new C().x, new D().x];
export const t: [boolean, number] = [new C().x, new D().x];
`,
    },
    ["main.ts(4,38) TS2322", "main.ts(4,49) TS2322"],
  ],
  // In a declaration file, the rest of an exported class is in the await context too, whichever parser reads the file.
  [
    "an exported class in a declaration file",
    { skipLibCheck: false },
    {
      "main.d.ts": `export class C { [await]: 1 }\n`,
    },
    ["main.d.ts(1,24) TS1109"],
  ],
  [
    "an exported class in a declaration file with a syntax error",
    { skipLibCheck: false },
    {
      "main.d.ts": `export class C { [await]: 1 }\nlet x = ;\n`,
    },
    ["main.d.ts(1,24) TS1109", "main.d.ts(2,9) TS1109"],
  ],
  [
    "exported classes in a declaration file that isn't checked",
    {},
    {
      "main.d.ts": `export declare class C extends (await) {}\nexport declare class D { [await]: number }\n`,
      "other.ts": `export const n: string = 1;\n`,
    },
    ["main.d.ts(1,38) TS1109", "main.d.ts(2,32) TS1109"],
  ],
  [
    "a class expression with an export modifier in a declaration file",
    { skipLibCheck: false },
    {
      "main.d.ts": `declare const f: any;
export {};
const c = @f export class { [await] = 1 };
`,
    },
    ["main.d.ts(3,35) TS1109"],
  ],
])("%s", async (_, options, files, errors) => {
  using dir = tempDir("check-javascript-and-declaration-files", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options }, include: ["**/*"] }),
    ...files,
  });
  const { stdout, stderr, exitCode } = await run([bunExe(), "check", "--no-pretty", "--all"], String(dir), {
    ...bunEnv,
    NO_COLOR: "1",
  });
  const told = (stdout + stderr).matchAll(/^([\w.]+\(\d+,\d+\)): error (TS\d+)/gm);
  expect({ told: [...told].map(([, at, code]) => `${at} ${code}`).sort(), exitCode }).toEqual({
    told: errors.sort(),
    exitCode: 1,
  });
});
