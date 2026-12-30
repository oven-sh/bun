// TypeScript reports TS1260 for a keyword with a `\u` escape where its parser moves past the keyword with `nextToken`.
// It reports nothing where it makes a name of the word (`createIdentifier`), and nothing where the reader of a JSDoc
// comment moves past a word: only the parser functions that the reader calls for a type or an expression report it.
// Every expectation is what TypeScript 7.1.1-rc prints.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const options = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  lib: ["esnext"],
  types: [],
  skipLibCheck: true,
  jsx: "preserve",
  allowJs: true,
  checkJs: true,
};

async function check(files: Record<string, string>, compilerOptions: object = options, ...args: string[]) {
  const tsconfig = JSON.stringify({ compilerOptions });
  using dir = tempDir("check-escaped-keywords", { "tsconfig.json": tsconfig, ...files });
  const command = [bunExe(), "check", "--no-pretty", ...args];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const errors = (stdout + stderr).split("\n").filter(line => line.includes("error TS"));
  return { errors, exitCode };
}

const escapedKeyword = "error TS1260: Keywords cannot contain escape characters.";

/** Writes every `«word»` of `text` with its first letter as an escape. Returns the text and where the words are. */
function escaped(name: string, text: string) {
  const positions: string[] = [];
  let [result, line, lineStart] = ["", 1, 0];
  for (const part of text.split(/(«\w+»|\n)/)) {
    if (!part.startsWith("«")) {
      result += part;
      if (part === "\n") [line, lineStart] = [line + 1, result.length];
      continue;
    }
    positions.push(`${name}(${line},${result.length - lineStart + 1})`);
    result += `\\u${part.charCodeAt(1).toString(16).padStart(4, "0")}${part.slice(2, -1)}`;
  }
  return { text: result, positions };
}

test.concurrent("a keyword with an escape is an error where the parser moves past it as a keyword", async () => {
  const sources = {
    "statements.ts": `declare const a: any;
«debugger»;
«if» (a) {} «else» {}
«do» {} «while» (a);
«while» (a) {}
«for» (;;) {}
«for» (const k «in» a) {}
«for» (const v «of» a) {}
x: for (;;) { «break» x; }
y: for (;;) { «continue» y; }
«switch» (a) { «case» 1: «default»: }
«try» {} «catch» {} «finally» {}
«throw» a;
«function» f() { «return» 1; }
«var» v1 = 1;
«let» v2 = 1;
«const» v3 = 1;
«using» v4 = null;
«await» using v5 = null;
await «using» v6 = null;
«enum» E1 {}
const «enum» E2 {}
«namespace» N1 {}
«module» N2 {}
«declare» const v7: number;
«abstract» class C1 {}
«async» function g() {}
«export» const v8 = 1;
export «default» a;
`,
    "expressions.ts": `declare const a: any, b: any;
class A { m() { «super».m; «this»; } }
[«true», «false», «null»];
function* g() { «yield» 1; }
a «as» any;
a «satisfies» any;
a «in» b;
a «instanceof» b;
«await» a;
«delete» a.b;
«typeof» a;
«void» a;
«new» a();
«import»("./statements");
import.«defer»("./statements");
import.«source»("./statements");
({ «get» x() { return 1; }, «set» y(v) {} });
«async» x => x;
(«async» () => 1);
(«function» () {});
(«class» {});
export {};
`,
    "types.ts": `declare const a: any;
let t1: «number»;
let t2: «string» | «boolean» | «undefined» | «null» | «void»;
let t3: «true» | «false»;
type T4<T> = T «extends» string ? 1 : 2;
type T5<T> = T extends («infer» U)[] ? U : never;
type T6<T> = T extends [«infer» U «extends» string] ? U : never;
type T7 = «keyof» typeof a;
type T8 = «readonly» string[];
declare const t9: «unique» symbol;
let t10: «typeof» a;
type T11 = { «readonly» [K «in» string «as» K]: 1 };
function p1(x: any): x «is» string { return true; }
function p2(x: any): «asserts» x {}
class P { p3(): this «is» P { return true; } p4(): asserts «this» {} }
let t12: «new» () => object;
let t13: «abstract» new () => object;
let t14: «import»("./statements");
interface I15 { «get» x(): number; «new» (): I15 }
«interface» I16 «extends» I15 {}
«type» T17 = 1;
export {};
`,
    "classes.ts": `«class» B {}
interface I {}
class C «extends» B «implements» I {
  «static» {}
  «static» s = 1;
  «public» a = 1;
  «private» b = 1;
  «protected» c = 1;
  «readonly» d = 1;
  «declare» e: number;
  «accessor» f = 1;
  «override» toString() { return ""; }
  «async» g() {}
  «get» h() { return 1; }
  «set» h(v) {}
  «constructor»() { super(); }
}
«abstract» class D { «abstract» m(): void; }
class E { constructor(«public» x: number, «readonly» y: number) {} }
export {};
`,
    "modules.ts": `«import» d1 from "./statements";
import d2 «from» "./statements";
import * «as» n3 from "./statements";
import { v8 «as» v4 } from "./statements";
import j5 from "./statements" «with» { type: "json" };
import r6 = «require»("./statements");
«export» {};
export * «as» n7 «from» "./statements";
export «type» { T17 } from "./types";
export «as» namespace G;
import source s8 «from» "./statements";
import defer * «as» n9 from "./statements";
`,
    "ambient.d.ts": `declare module "*.css" «with» { type: "css" } {}
declare module "*.txt" «with» { type: "text" };
`,
  };
  const files: Record<string, string> = {};
  const positions: string[] = [];
  for (const [name, source] of Object.entries(sources)) {
    const file = escaped(name, source);
    files[name] = file.text;
    positions.push(...file.positions);
  }
  const found = await check(files);
  expect({ ...found, errors: found.errors.toSorted() }).toEqual({
    errors: positions.map(position => `${position}: ${escapedKeyword}`).toSorted(),
    exitCode: 1,
  });
});

test.concurrent("a word with an escape that the parser reads as a name is no error", async () => {
  const { text } = escaped(
    "names.ts",
    `import { «default» as d } from "./b";
import «type» { T } from "./b";
declare const o: any;
o.«if»;
o?.«class»;
export const literal = { «if»: 1, «class»() {}, get «new»() { return 1; } };
export class C { «if» = 1; «delete»() {} static «typeof» = 1; }
export function f(«this»: any) {}
export type F = («this»: any) => void;
export const c1 = o as «const»;
export const c2 = <«const»>o;
export var «type» = 1, «async» = 1, «of» = 1, «as» = 1, «global» = 1;
«type» = «async»;
export interface I { «if»: 1; «new»: T }
export enum E { «if», «class» }
export namespace N.«if» {}
export { d as «if» };
`,
  );
  const files = { "names.ts": text, "b.ts": "export default 1;\nexport type T = number;\n" };
  const notLiteral =
    "error TS1355: A 'const' assertion can only be applied to references to enum members, or string, number, boolean, array, or object literals.";
  // The escaped `const` is the `const` of an assertion.
  expect(await check(files)).toEqual({
    errors: [`names.ts(10,19): ${notLiteral}`, `names.ts(11,31): ${notLiteral}`],
    exitCode: 1,
  });
});

test.concurrent(
  "a name in a tag is no keyword, and a keyword in a type or in a default value is reported",
  async () => {
    const files = {
      "names.js": String.raw`class Base {}
/** @interface */
class I {}
/** @extends {\u006beyof.Base} */
export class A extends Base {}
/** @implements {re\u0061donly.I} */
export class B {}
/**
 * @template \u0074ype
 * @see {\u0074ype.x}
 * @param {number} \u0069f
 */
export function f(a) {}
`,
      "types.js": String.raw`/** @type {number \u0069f} */
export const a = 1;
/** @type {numbe\u0072} */
export const b = "";
/** @type {\u0074ype.x} */
export const c = 1;
/** @param {boolean} [d=\u0074rue] */
export function f(d) {}
`,
      "more.js": String.raw`/** @type {\u0069f} */
export const a = 1;
/** @see {a.\u0074ype} */
export const b = 1;
/** @this number \u0069f */
export function f() {}
/** @type {(\u0074his: number) => void} */
export const g = function () {};
/** @type {\u0074ypeof a} */
export const h = 1;
/** @typedef {number extends (infer U \u0065xtends (string) ? 1 : 2) ? 3 : 4} T */
`,
    };
    expect(await check(files)).toEqual({
      errors: [
        String.raw`more.js(1,12): error TS2304: Cannot find name '\u0069f'.`,
        `more.js(9,12): ${escapedKeyword}`,
        `more.js(11,39): ${escapedKeyword}`,
        String.raw`names.js(4,15): error TS2503: Cannot find namespace '\u006beyof'.`,
        "names.js(4,26): error TS8023: JSDoc '@extends Base' does not match the 'extends Base' clause.",
        String.raw`names.js(6,18): error TS2503: Cannot find namespace 're\u0061donly'.`,
        "names.js(11,20): error TS8024: JSDoc '@param' tag has name 'if', but there is no parameter with that name.",
        "names.js(13,19): error TS7006: Parameter 'a' implicitly has an 'any' type.",
        "types.js(1,19): error TS1005: '}' expected.",
        `types.js(3,12): ${escapedKeyword}`,
        "types.js(4,14): error TS2322: Type 'string' is not assignable to type 'number'.",
        String.raw`types.js(5,12): error TS2503: Cannot find namespace '\u0074ype'.`,
        `types.js(7,25): ${escapedKeyword}`,
      ],
      exitCode: 1,
    });
  },
);

// In a TypeScript file a comment is read for its `@param` tag, because the function reads `arguments`.
test.concurrent.each([
  ["a JavaScript file that is checked", { ...options, checkJs: true }],
  ["a JavaScript file that is not checked", { ...options, checkJs: false }],
])("a keyword of the file after a statement with a comment is a syntax error in %s", async (_, compilerOptions) => {
  const statement = String.raw`export const a = 1
\u0076ar c = "";
`;
  const typed = String.raw`export function f(a: number) { return arguments.length }
\u0076ar c = "";
`;
  const files = {
    "braces.js": `/** @type {number} */\n${statement}`,
    "callback.js": `/** @callback Cb */\n${statement}`,
    "word.js": `/** @type number */\n${statement}`,
    "braces_typed.ts": `/** @param {number} a */\n${typed}`,
    "callback_typed.ts": `/** @callback Cb */\n${typed}`,
    "word_typed.ts": `/** @param a */\n${typed}`,
  };
  expect(await check(files, compilerOptions)).toEqual({
    errors: Object.keys(files)
      .toSorted()
      .map(name => `${name}(3,1): ${escapedKeyword}`),
    exitCode: 1,
  });
});

test.concurrent("a keyword that the parser reads again after it went back has one error", async () => {
  const files = {
    // `tryParseConstraintOfInferType` gives up at the `?`.
    "infer.ts": String.raw`export type A<T> = T extends (infer U \u0065xtends (string) ? 1 : 2) ? 3 : 4;
`,
    // `reparseTopLevelAwait` parses the statement again.
    "await.ts": String.raw`\u0076ar f = { \u0061wait }, g = \u0061wait;
export {};
`,
    // The word after the closing tag is scanned as a token of an expression first, then as text.
    "text.tsx": String.raw`declare namespace JSX { interface IntrinsicElements { [k: string]: any } }
export const a = <x><b></c>\u0076ar rest</x>;
`,
  };
  expect(await check(files)).toEqual({
    errors: [
      `await.ts(1,1): ${escapedKeyword}`,
      "await.ts(1,27): error TS1005: ':' expected.",
      `await.ts(1,34): ${escapedKeyword}`,
      "await.ts(1,44): error TS1109: Expression expected.",
      `infer.ts(1,39): ${escapedKeyword}`,
      "text.tsx(2,26): error TS17002: Expected corresponding JSX closing tag for 'b'.",
    ],
    exitCode: 1,
  });
});

// TypeScript's parser makes a name of these words. `bun run` reads the keyword, and a compile build reads what
// `bun run` reads.
test.concurrent(
  "a compile build reports the escape in a `this` parameter and in the `const` of an assertion",
  async () => {
    const { text, positions } = escaped(
      "a.ts",
      `export function f(«this»: number) {}
export type F = («this»: number) => void;
export const a = [1] as «const»;
export const b = <«const»>[1];
`,
    );
    expect(await check({ "a.ts": text }, options, "--aot", "a.ts")).toEqual({
      errors: positions.map(position => `${position}: ${escapedKeyword}`),
      exitCode: 1,
    });
  },
);

// TypeScript's first parse reads a top-level `await` as a name. The escape doesn't change that, and the message for a
// `this` parameter has the name as it's written.
test.concurrent(
  "a word that is `await` with an escape is read as TypeScript reads it, and the file is checked",
  async () => {
    const files = {
      "implicit.ts": String.raw`export function f(\u0074his) {}
`,
      "index.ts": String.raw`class C { [\u0061wait: string]: number; }
const n: number = "";
`,
    };
    expect(await check(files)).toEqual({
      errors: [
        "implicit.ts(1,19): error TS7006: Parameter '\\u0074his' implicitly has an 'any' type.",
        "index.ts(2,7): error TS2322: Type 'string' is not assignable to type 'number'.",
      ],
      exitCode: 1,
    });
  },
);

// TS1390 prints the keyword without the escape.
test.concurrent(
  "an escaped word where a name or a keyword is missing has the errors of TypeScript's parser",
  async () => {
    const files = {
      "alias.ts": String.raw`export type \u0061wait = number;
`,
      "attributes.ts": String.raw`export * from "./b" \u0061wait { type: "json" };
`,
      "b.ts": String.raw`export const x = 1;
`,
      "enum.ts": String.raw`export enum \u0061wait {}
`,
      "parameters.ts": String.raw`function f(\u0063lass) {}
function g(a, \u0065num) {}
`,
      "try.ts": String.raw`try {} \u0061wait {}
export {};
`,
    };
    expect(await check(files)).toEqual({
      errors: [
        "alias.ts(1,1): error TS1109: Expression expected.",
        "alias.ts(1,13): error TS2457: Type alias name cannot be 'await'.",
        "alias.ts(1,24): error TS1109: Expression expected.",
        "attributes.ts(1,21): error TS1260: Keywords cannot contain escape characters.",
        "parameters.ts(1,12): error TS1390: 'class' is not allowed as a parameter name.",
        "parameters.ts(1,22): error TS1005: '{' expected.",
        "parameters.ts(2,15): error TS1390: 'enum' is not allowed as a parameter name.",
        "parameters.ts(2,24): error TS1003: Identifier expected.",
        "try.ts(1,8): error TS1260: Keywords cannot contain escape characters.",
      ],
      exitCode: 1,
    });
  },
);

// Only the parser functions that the reader of a JSDoc comment calls report the escape.
test.concurrent(
  "an escaped word in an `@import` tag, in type arguments and in front of a type parameter of a tag",
  async () => {
    const files = {
      "b.ts": String.raw`export const x = 1, y = 2;
export default 3;
export type T = number;
`,
      "heritage.js": String.raw`class Base {}
/** @augments {Base<\u0069f>} */
export class A extends Base {}
/** @augments {Base<\u0073tring>} */
export class B extends Base {}
/** @type {Array<\u0069f>} */
export const a = [];
`,
      "imports.js": String.raw`/** @import \u0074ype from "./b" */
/** @import * as \u0069f from "./b" */
/** @import * \u0061s ns from "./b" */
/** @import { x } \u0066rom "./b" */
/** @import { y } \u0069f "./b" */
/** @import { T } from "./b" \u0073tring { a: "b" } */
export {};
`,
      "template.js": String.raw`/** @template \u006fut T */
export function f() {}
/** @template \u0074ype T */
export function g() {}
/** @template T, \u0074ype */
export function h() {}
/** {@link \u0074ype.x} and {@linkcode a.\u0074ype} */
export const a = 1;
/** @type {[\u0069f: number]} */
export const t = [1];
`,
    };
    expect(await check(files)).toEqual({
      errors: [
        "heritage.js(2,20): error TS1099: Type argument list cannot be empty.",
        "heritage.js(2,21): error TS1005: '>' expected.",
        "heritage.js(4,21): error TS1260: Keywords cannot contain escape characters.",
        "heritage.js(5,24): error TS2315: Type 'Base' is not generic.",
        "heritage.js(6,12): error TS2314: Generic type 'Array<T>' requires 1 type argument(s).",
        "heritage.js(6,17): error TS1099: Type argument list cannot be empty.",
        "heritage.js(6,18): error TS1005: '>' expected.",
        "imports.js(2,18): error TS1359: Identifier expected. '\\u0069f' is a reserved word that cannot be used here.",
        "imports.js(3,15): error TS1260: Keywords cannot contain escape characters.",
        "imports.js(4,19): error TS1260: Keywords cannot contain escape characters.",
        "imports.js(5,19): error TS1005: 'from' expected.",
        "template.js(1,15): error TS1260: Keywords cannot contain escape characters.",
        "template.js(1,15): error TS1274: 'out' modifier can only appear on a type parameter of a class, interface or type alias",
        "template.js(9,13): error TS1110: Type expected.",
        "template.js(10,14): error TS2322: Type '[number]' is not assignable to type '[]'.",
      ],
      exitCode: 1,
    });
  },
);

// The files that a build only reads for their types follow TypeScript. The file that it compiles is read as `bun run`
// reads it. A keyword that the parser only rejects the file at is reported too.
test.concurrent(
  "a compile build reports the escape where `bun run` reads a keyword, and not in a declaration file",
  async () => {
    const files = {
      "a.ts": `import type { G } from "./types";\nimport { g } from "./c";\nexport const used: G | typeof g = g;\n`,
      "types.d.ts": String.raw`export type G = (\u0074his: number) => void;` + "\n",
      "c.ts": String.raw`export function g(\u0074his: number) {}` + "\n",
      "infer.ts": String.raw`export type A<T> = T extends (infer U \u0065xtends (string) ? 1 : 2) ? 3 : 4;` + "\n",
      "thrown.js": String.raw`throw
\u0076ar x;
`,
      "documented.js": String.raw`/** @type {number} */
export const a = 1;
\u0076ar c = "";
`,
    };
    const aot = (name: string) => check(files, { ...options, skipLibCheck: false }, "--aot", name);
    const [typed, inferred, thrown, documented] = await Promise.all([
      aot("a.ts"),
      aot("infer.ts"),
      aot("thrown.js"),
      aot("documented.js"),
    ]);
    expect(typed).toEqual({ errors: [`c.ts(1,19): ${escapedKeyword}`], exitCode: 1 });
    expect(inferred).toEqual({ errors: [`infer.ts(1,39): ${escapedKeyword}`], exitCode: 1 });
    expect(thrown.errors).toContain(`thrown.js(2,1): ${escapedKeyword}`);
    expect(documented).toEqual({ errors: [`documented.js(3,1): ${escapedKeyword}`], exitCode: 1 });
  },
);
