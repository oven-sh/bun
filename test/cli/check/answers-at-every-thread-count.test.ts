// Runs alone: it keeps every processor busy.
// What `bun check` reports must not depend on how many threads check the program. The errors below are TypeScript's, but a name that isn't declared is always
// reported. TypeScript 7.0 can lose that error inside two messages.
// With several threads, the check of a file can begin before the check of an earlier one ends. It's then discarded if what it found depends on that, and
// the file is checked again. Whatever the discarded check has published stays, and must not keep the next check from finding an error.
import { expect, test } from "bun:test";
import { bunEnv, bunExe, tempDir } from "harness";
import { run } from "../../aot/harness/run";

const compilerOptions = {
  strict: true,
  noEmit: true,
  target: "esnext",
  module: "esnext",
  moduleResolution: "bundler",
  types: [],
};

// Each file calls a function of each of the three files before it.
const callers = Array.from({ length: 40 }, (_, i) => {
  const before = [i - 1, i - 2, i - 3].filter(k => k >= 0);
  const lines = [
    ...before.map(k => `const m${k} = require("./m${k + 10}");`),
    "/** @type {(a: Array, b: typeof x) => void} */",
    "exports.f = x => x;",
    ...before.map(k => `m${k}.f([], 1);`),
  ];
  return { file: `m${i + 10}.js`, line: before.length + 1, text: lines.join("\n") };
});

// The default of `I`'s type parameter leads back to `I` without type arguments. That's an error if the file with `M` is checked
// first, and not if the one with `I` is. The files are named in alphabetical order.
const defaultsThatLeadBack = (names: string[], [m, g]: [string, string]) =>
  Array.from({ length: 8 }, (_, i) => {
    const file = { I: `${names[0]}${i}`, G: `${names[1]}${i}`, M: `${names[2]}${i}` };
    const texts = {
      [file.I]: `import type { G } from "./${file.G}";\nexport interface I<T = G<'a'>> { t: T }\n`,
      [file.G]: `import type { M } from "./${file.M}";\n${g}\n`,
      [file.M]: `import type { I } from "./${file.I}";\nexport function f(x: I) {}\n${m}\n`,
    };
    return Object.fromEntries(
      Object.keys(texts)
        .sort()
        .map(name => [`${name}.ts`, texts[name]]),
    );
  }).reduce((all, files) => ({ ...all, ...files }));

// Of every three tags, two contain a missing name.
const tags = Array.from({ length: 1500 }, (_, i) => {
  const type = ["{missing#}", "{typeof missing#}", "{number=}"][i % 3].replace("#", String(i));
  const text =
    i % 3 === 2 ? `/** @param ${type} a */\nexports.f${i} = a => a;` : `/** @type ${type} */\nexports.f${i} = 1;`;
  return { text, line: 2 * i + 1, column: [12, 19][i % 3], name: `missing${i}` };
});

// A file that begins with them is checked after the files that come later.
const statements = Array.from({ length: 400 }, (_, i) => `[${i}].map(a => [a].map(b => ({ a, b })));`).join(" ");

// While `store` is resolved, `this.name` in a getter is a function. Later it's what the getter returns.
const store = `type Getters = Record<string, ((state: object) => any) | (() => any)>;
type Results<G> = { readonly [K in keyof G]: G[K] extends (...a: any[]) => infer R ? R : object };
export declare function store<G extends Getters>(o: { getters?: G & ThisType<Results<G>> & Getters }): () => Results<G>;
`;

const schemas = Array.from({ length: 40 }, (_, i) => ({
  file: `s${i + 10}.ts`,
  text: `import { schema as part } from "./s${i === 0 ? 49 : (i >> 1) + 10}";
export const schema = Object.freeze({ text: String("x"), ${i === 0 ? "" : "part"} });
export const wrong: number = part.text;
`,
}));

const programs: Record<string, { files: Record<string, string>; options?: object; errors: string[] }> = {
  // `first.ts` is checked while `a.ts` is on its way to the variances.
  "variances of a cycle that a file decides before it gets to another cycle": {
    files: {
      "first.ts": `${statements.split(";", 20).join(";")}\nexport {};\n`,
      "t.ts": `// @ts-nocheck
export interface A<T> { p0: { p: C<T> } }
export interface B<T> { p0: B<T>; p1: D<C<T>> }
export class C<T> { p0: A<(x: T) => void>; p1: A<T>; p2: D<C<T>>; q: D<1> extends D<number> ? T : (x: T) => void; }
export interface D<T> { p0: C<C<T>>; p1: T }
`,
      "a.ts": `import type * as t from "./t";
${statements}
const a: t.A<string> = null! as t.A<"">;
declare global { var ring: typeof ring }
const c: t.C<string> = null! as t.C<"">;
const d: t.D<string> = null! as t.D<"">;
const b: t.B<string> = null! as t.B<"">;
`,
    },
    options: { lib: ["es5"], skipLibCheck: true },
    errors: ["a.ts(4,22): error TS2502: 'ring' is referenced directly or indirectly in its own type annotation."],
  },
  "schemas that are made of those of other files": {
    files: Object.fromEntries(schemas.map(it => [it.file, it.text])),
    options: { lib: ["es5"], skipLibCheck: true },
    errors: schemas.map(it => `${it.file}(3,14): error TS2322: Type 'string' is not assignable to type 'number'.`),
  },
  "a circular constraint before an enum that reads its own member": {
    files: {
      "a.ts": "export {};\n",
      "b.ts": "function f<T extends ReturnType<typeof f>>() {}\nenum E { A = A < 1 }\n",
    },
    errors: [
      "b.ts(1,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(2,14): error TS18033: Type 'boolean' is not assignable to type 'number' as required for computed enum member values.",
      "b.ts(2,14): error TS2565: Property 'A' is used before being assigned.",
    ],
  },
  "a circular constraint and a default that reads the function": {
    files: {
      "a.ts": "export {};\n",
      "b.ts": "function f<T extends Parameters<typeof f> = (typeof f)['a']>(x: T) {}\n",
    },
    errors: [
      "b.ts(1,22): error TS2313: Type parameter 'T' has a circular constraint.",
      "b.ts(1,45): error TS2716: Type parameter 'T' has a circular default.",
      "b.ts(1,56): error TS2339: Property 'a' does not exist on type '<T>(x: T) => void'.",
    ],
  },
  "a result in the body of a with statement": {
    files: {
      "a.ts": "export {};\n",
      "b.ts":
        "class C<T = Error> implements C {\n  m() {\n    with (C) return missing;\n  }\n}\nenum E { A = A < 1 }\n",
    },
    errors: [
      "b.ts(3,21): error TS2304: Cannot find name 'missing'.",
      "b.ts(3,5): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(3,5): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(6,14): error TS18033: Type 'boolean' is not assignable to type 'number' as required for computed enum member values.",
      "b.ts(6,14): error TS2565: Property 'A' is used before being assigned.",
    ],
  },
  "a misplaced export of a missing name": {
    files: {
      "a.ts": "export {};\n",
      "b.mts":
        "class C {\n  static {\n    for (;;) class D<T = Parameters> implements D {\n      m() {\n        try {\n          for (;;) import x = a;\n        } catch {}\n        export = missing;\n      }\n    }\n    if (y) enum E { A = z }\n  }\n}\n",
      "c.tsx": "function z() {\n  return function () {\n    try {\n      return super.m;\n    } catch {}\n  };\n}\n",
    },
    errors: [
      "b.mts(11,25): error TS18033: Type '() => () => any' is not assignable to type 'number' as required for computed enum member values.",
      "b.mts(11,9): error TS2304: Cannot find name 'y'.",
      "b.mts(3,20): error TS1156: 'class' declarations can only be declared inside a block.",
      "b.mts(3,26): error TS2314: Generic type 'Parameters' requires 1 type argument(s).",
      "b.mts(6,20): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "b.mts(6,31): error TS2503: Cannot find namespace 'a'.",
      "b.mts(8,18): error TS2304: Cannot find name 'missing'.",
      "b.mts(8,9): error TS1231: An export assignment must be at the top level of a file or module declaration.",
      "c.tsx(4,14): error TS2660: 'super' can only be referenced in members of derived classes or object literal expressions.",
    ],
  },
  "an implicit any in the body of a later file's with statement": {
    files: {
      "a.ts": "function f() {\n  v;\n}\n",
      "b.ts": "with (x) try {\n  var v;\n} catch {}\n",
    },
    errors: [
      "a.ts(2,3): error TS7005: Variable 'v' implicitly has an 'any' type.",
      "b.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(1,7): error TS2304: Cannot find name 'x'.",
      "b.ts(2,7): error TS7034: Variable 'v' implicitly has type 'any' in some locations where its type cannot be determined.",
    ],
  },
  "an assignment in the body of a later file's with statement": {
    files: {
      "h.d.ts": "declare const o: any;\n",
      "a.ts": "@v class {}\n",
      "b.ts": "with (o) {\n  enum E {}\n  for (var v in `${(o = o)}`) {}\n}\n",
    },
    errors: [
      "a.ts(1,1): error TS1211: A class declaration without the 'default' modifier must have a name.",
      "a.ts(1,2): error TS1238: Unable to resolve signature of class decorator when called as an expression.",
      "b.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(3,21): error TS2588: Cannot assign to 'o' because it is a constant.",
    ],
  },
  "a missing name in the body of a with statement that an earlier file needs": {
    files: {
      "h.d.ts": "declare const o: any;\n",
      "b.ts": "q;\n",
      "a.ts": "with (o) for (var v in x) ;\nvar q = v;\n",
    },
    options: { strict: false },
    errors: [
      "a.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(1,24): error TS2304: Cannot find name 'x'.",
    ],
  },
  "a missing name in the body of a with statement that only an earlier file needs": {
    files: {
      "h.d.ts": "declare const o: any;\n",
      "b.ts": "v;\n",
      "a.ts": "with (o) { var v = x; }\n",
    },
    options: { strict: false },
    errors: [
      "a.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(1,20): error TS2304: Cannot find name 'x'.",
    ],
  },
  "a missing name in the body of a with statement that no file needs": {
    files: {
      "h.d.ts": "declare const o: any;\n",
      "b.ts": "export {};\n",
      "a.ts": "with (o) { var v = x; }\n",
    },
    options: { strict: false },
    errors: [
      "a.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  },
  "a var that shadows a const, in the body of a with statement, needed by an earlier file": {
    files: {
      "h.d.ts": "declare const o: any;\n",
      "b.ts": "v;\n",
      "a.ts": "for (const v of [1]) with (o) { var v = 1; }\n",
    },
    options: { strict: false },
    errors: [
      "a.ts(1,22): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(1,22): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
    ],
  },
  "a var that shadows a const, in a static block in the body of a with statement": {
    files: {
      "h.d.ts": "declare const o: any;\n",
      "a.ts": "with (o) { var C = class { static { const v = 1; { var v = 1; } } }; }\nC;\n",
    },
    options: { strict: false },
    errors: [
      "a.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "a.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "a.ts(1,43): error TS2451: Cannot redeclare block-scoped variable 'v'.",
      "a.ts(1,56): error TS2451: Cannot redeclare block-scoped variable 'v'.",
      "a.ts(1,56): error TS2481: Cannot initialize outer scoped variable 'v' in the same scope as block scoped declaration 'v'.",
    ],
  },
  "a missing name that an earlier file first needs inside two messages": {
    files: {
      "a.mts": "let z: typeof v0;\n",
      "m1.ts": "const { v0 } = (async => (class extends function* () { yield v24 } {}));\n",
    },
    errors: [
      "m1.ts(1,17): error TS7006: Parameter 'async' implicitly has an 'any' type.",
      "m1.ts(1,41): error TS2507: Type '() => Generator<any, void, unknown>' is not a constructor function type.",
      "m1.ts(1,62): error TS2304: Cannot find name 'v24'.",
      "m1.ts(1,9): error TS2339: Property 'v0' does not exist on type '(async: any) => typeof (Anonymous class)'.",
    ],
  },
  "an alias that two files first need from different places of its own cycle": {
    files: {
      "c22_0.ts":
        "export type G23<T> = T extends import('./c22_3').M29<string[]> ? { v: T; n: import('./c22_3').M29<string[]> } : [T, import('./c22_3').M29<string[]>];\n",
      "c22_1.ts":
        "import type { M29 } from './c22_3';\nexport type G26<T> = T extends M29<1> ? { v: T } : [T, M29<1>];\n",
      "c22_3.ts":
        "export type M29<T> = { readonly [K in keyof T]?: import('./c22_0').G23<symbol> } & { o: import('./c22_0').G23<symbol> };\n",
    },
    options: { lib: ["esnext", "dom"], skipLibCheck: true },
    errors: [
      "c22_0.ts(1,13): error TS2456: Type alias 'G23' circularly references itself.",
      "c22_3.ts(1,50): error TS2315: Type 'G23' is not generic.",
      "c22_3.ts(1,89): error TS2315: Type 'G23' is not generic.",
    ],
  },
  "a mapped type in the body of a `with` statement": {
    files: {
      "a.ts": "export {};\n",
      "b.ts": "with (v) {\n  var v: { [K in T]: 1 };\n}\n",
    },
    errors: [
      "b.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(1,7): error TS2454: Variable 'v' is used before being assigned.",
      "b.ts(2,18): error TS2304: Cannot find name 'T'.",
    ],
  },
  "a mapped type over the keys of a missing type in the body of a `with` statement": {
    files: {
      "a.ts": "if ([]) {\n}\n",
      "b.ts": "declare var d: any;\nwith (d) {\n  var v: { [K in keyof T]: T[K] } = { ...d };\n}\nv;\n",
      "c.ts": "with (w) {\n  var w: { [K in T]: K };\n}\n",
    },
    errors: [
      "a.ts(1,5): error TS2872: This kind of expression is always truthy.",
      "b.ts(2,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(2,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(3,24): error TS2304: Cannot find name 'T'.",
      "c.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "c.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "c.ts(1,7): error TS2454: Variable 'w' is used before being assigned.",
      "c.ts(2,18): error TS2304: Cannot find name 'T'.",
    ],
  },
  "a name declared in the body of a `with` statement that a later file reads": {
    files: {
      "a.ts": "if ([]) {\n}\n",
      "b.ts": "export {};\ndeclare global {\n  var q: typeof w;\n}\nwith (w) {\n  var w: { [K in T]: 1 };\n}\n",
      "c.ts": "q.x;\n",
    },
    errors: [
      "a.ts(1,5): error TS2872: This kind of expression is always truthy.",
      "b.ts(5,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(5,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(5,7): error TS2454: Variable 'w' is used before being assigned.",
      "b.ts(6,18): error TS2304: Cannot find name 'T'.",
    ],
  },
  "a misplaced export in a class that is compared with itself": {
    files: {
      "a.ts": "export {};\n",
      "b.ts": "class C<T = []> implements C {\n  m() {\n    export default new x<Y>();\n  }\n}\n",
      "c.ts": "namespace N {\n  class C<T = []> implements C {\n    m() {\n      export = { a: x };\n    }\n  }\n}\n",
    },
    errors: [
      "b.ts(3,24): error TS2304: Cannot find name 'x'.",
      "b.ts(3,26): error TS2304: Cannot find name 'Y'.",
      "b.ts(3,5): error TS1258: A default export must be at the top level of a file or module declaration.",
      "c.ts(4,21): error TS2304: Cannot find name 'x'.",
      "c.ts(4,7): error TS1231: An export assignment must be at the top level of a file or module declaration.",
    ],
  },
  "a `@type` tag of an assignment whose function later files call": {
    files: Object.fromEntries(callers.map(({ file, text }) => [file, text])),
    options: { allowJs: true, checkJs: true },
    errors: callers.flatMap(({ file, line }) => [
      `${file}(${line},16): error TS2314: Generic type 'Array<T>' requires 1 type argument(s).`,
      `${file}(${line},33): error TS2304: Cannot find name 'x'.`,
    ]),
  },
  "a missing name in a `@type` tag that only an earlier file reads": {
    files: {
      "a.js": "import('./b');\n/** @type {typeof x} */\nexports.y = 1;\n",
      "b.js": "const a = require('./a');\na.y;\n",
      "c.js":
        "import('./d');\nclass C {\n  constructor() {\n    /** @type {{ a: typeof z }} */\n    this.p = {};\n  }\n}\nexports.C = C;\n",
      "d.js": "const c = require('./c');\nnew c.C().p.q;\n",
    },
    options: { allowJs: true, checkJs: true },
    errors: [
      "a.js(2,19): error TS2304: Cannot find name 'x'.",
      "c.js(4,28): error TS2304: Cannot find name 'z'.",
      "c.js(5,5): error TS2741: Property 'a' is missing in type '{}' but required in type '{ a: any; }'.",
      "d.js(2,13): error TS2339: Property 'q' does not exist on type '{ a: any; }'.",
    ],
  },
  "a missing name in a `@type` tag that two earlier files read, the first inside two messages": {
    files: {
      "b.js": [
        "import('./a1');",
        "import('./a2');",
        "/** @type {typeof x} */",
        "exports.x = 1;",
        "// @ts-expect-error",
        "/** @type {typeof y} */",
        "exports.y = 1;",
        "/** @type {typeof z} */",
        "exports.z = 1;",
      ].join("\n"),
      "a1.js":
        "const b = require('./b');\nconst { v } = () => class extends (function* () { yield [b.x, b.y]; }) {};\n",
      "a2.js": "const b = require('./b');\nb.x;\nb.y;\nb.z;\n",
    },
    options: { allowJs: true, checkJs: true },
    errors: [
      "a1.js(2,35): error TS2507: Type '() => Generator<any[], void, unknown>' is not a constructor function type.",
      "a1.js(2,9): error TS2339: Property 'v' does not exist on type '() => typeof (Anonymous class)'.",
      "b.js(3,19): error TS2304: Cannot find name 'x'.",
      "b.js(8,19): error TS2304: Cannot find name 'z'.",
    ],
  },
  "an error in a `@type` tag that two earlier files read, the first inside two messages": {
    files: {
      "b.js": [
        "import('./a1');",
        "import('./a2');",
        "/** @type {X} */",
        "exports.x = 1;",
        "// @ts-expect-error",
        "/** @type {Y} */",
        "exports.y = 1;",
        "/** @type {Array} */",
        "exports.w = null;",
        "/** @type {Z} */",
        "exports.z = 1;",
      ].join("\n"),
      "a1.js": [
        "const b = require('./b');",
        ...Array.from(
          { length: 100 },
          (_, i) => `[${i}].map(x => ({ x, y: [x].filter(y => y > ${i}) })).map(x => x.y.length);`,
        ),
        "const { v } = () => class extends (function* () { yield [b.x, b.y, b.w]; }) {};",
      ].join("\n"),
      "a2.js": "const b = require('./b');\nb.x;\nb.y;\nb.w;\nb.z;\n",
    },
    options: { allowJs: true, checkJs: true },
    errors: [
      "a1.js(102,35): error TS2507: Type '() => Generator<any[], void, unknown>' is not a constructor function type.",
      "a1.js(102,9): error TS2339: Property 'v' does not exist on type '() => typeof (Anonymous class)'.",
      "b.js(10,12): error TS2304: Cannot find name 'Z'.",
      "b.js(5,1): error TS2578: Unused '@ts-expect-error' directive.",
      "b.js(9,1): error TS2322: Type 'null' is not assignable to type 'any[]'.",
    ],
  },
  "a missing name in a function of a later file that an earlier file calls, before a name that is assigned": {
    files: {
      "b.ts":
        "import './a';\nlet v: any;\nexport function f() {\n  class C<T = typeof v> extends Missing {}\n  import x = C.a;\n  y = 1;\n  return new C();\n}\n",
      "a.ts": "import { f } from './b';\nf();\n",
    },
    errors: [
      "b.ts(4,33): error TS2304: Cannot find name 'Missing'.",
      "b.ts(4,9): error TS2310: Type 'C<T>' recursively references itself as a base type.",
      "b.ts(4,9): error TS2506: 'C' is referenced directly or indirectly in its own base expression.",
      "b.ts(5,14): error TS2702: 'C' only refers to a type, but is being used as a namespace here.",
      "b.ts(5,3): error TS1232: An import declaration can only be used at the top level of a namespace or module.",
      "b.ts(5,3): error TS2303: Circular definition of import alias 'x'.",
      "b.ts(6,3): error TS2304: Cannot find name 'y'.",
    ],
  },
  "a missing module in a `@type` tag that two earlier files read, the first inside two messages": {
    files: {
      "b.js": [
        "import('./a1');",
        "import('./a2');",
        "/** @type {import('./none1').N} */",
        "exports.x = 1;",
        "// @ts-expect-error",
        "/** @type {typeof import('./none2')} */",
        "exports.y = 1;",
        "/** @type {import('./none3').N} */",
        "exports.z = 1;",
      ].join("\n"),
      "a1.js":
        "const b = require('./b');\nconst { v } = () => class extends (function* () { yield [b.x, b.y]; }) {};\n",
      "a2.js": "const b = require('./b');\nb.x;\nb.y;\nb.z;\n",
    },
    options: { allowJs: true, checkJs: true },
    errors: [
      "a1.js(2,35): error TS2507: Type '() => Generator<any[], void, unknown>' is not a constructor function type.",
      "a1.js(2,9): error TS2339: Property 'v' does not exist on type '() => typeof (Anonymous class)'.",
      "b.js(5,1): error TS2578: Unused '@ts-expect-error' directive.",
      "b.js(8,19): error TS2307: Cannot find module './none3' or its corresponding type declarations.",
    ],
  },
  "a thousand tags with a missing name in a file that a later file reads": {
    files: {
      "a.js": tags.map(({ text }) => text).join("\n"),
      "b.js": ["const a = require('./a');", ...tags.map((_, i) => `a.f${i};`)].join("\n"),
    },
    options: { allowJs: true, checkJs: true },
    errors: tags
      .filter(({ column }) => column !== undefined)
      .map(({ line, column, name }) => `a.js(${line},${column}): error TS2304: Cannot find name '${name}'.`)
      .sort(),
  },
  "an import that only the message of an earlier file uses": {
    files: {
      "a.ts":
        "import { f } from './b';\nimport type { S, T, U } from './d';\nimport { C } from './c';\nexport const v = { a: f };\nC;\n",
      "b.ts": "export function f(y?: T) {}\n",
      "c.ts": "import { v } from './a';\nexport const C: number = v;\n",
      "d.ts": "export type S = 1;\nexport type T = 2;\nexport type U = 3;\n",
    },
    options: { noUnusedLocals: true },
    errors: [
      "a.ts(2,15): error TS6196: 'S' is declared but never used.",
      "a.ts(2,21): error TS6196: 'U' is declared but never used.",
      "b.ts(1,23): error TS2304: Cannot find name 'T'.",
      "c.ts(2,14): error TS2322: Type '{ a: (y?: T) => void; }' is not assignable to type 'number'.",
    ],
  },
  "a name that isn't found while an import of the same file is being resolved": {
    files: {
      "b.js":
        "missing.y;\nmodule.exports = { p: lost };\nconst { lost: l } = require('./a');\nconst { p: q } = require('./b');\nmodule.exports.v;\n",
      "a.ts": "import * as m from './b';\nexport const x: unknown = m.y;\n",
      "c.d.ts": "export { z } from './b';\ndeclare module '*.s' { const x: string; export default x; }\n",
    },
    options: { allowJs: true, checkJs: true },
    errors: [
      "b.js(1,1): error TS2304: Cannot find name 'missing'.",
      "b.js(2,1): error TS7022: 'export=' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.js(2,23): error TS2304: Cannot find name 'lost'.",
      "b.js(3,9): error TS2305: Module '\"./a\"' has no exported member 'lost'.",
      "b.js(4,12): error TS2303: Circular definition of import alias 'q'.",
      "b.js(4,9): error TS2305: Module '\"./b\"' has no exported member 'p'.",
      "c.d.ts(1,10): error TS2305: Module '\"./b\"' has no exported member 'z'.",
    ],
  },
  "a variable in the body of a with statement that a later file reads first": {
    files: {
      "a.ts":
        "type D = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;\ntype S = `${D}${D}${D}${D}`;\ndeclare const s: S;\nconst t: `${D}${D}${D}${D}` | 'x' = s;\nv;\n",
      "b.ts": "with (1) {\n  var v = [];\n}\n",
      "c.ts": "v = 1;\n",
    },
    errors: [
      "a.ts(5,1): error TS7005: Variable 'v' implicitly has an 'any[]' type.",
      "b.ts(1,1): error TS1101: 'with' statements are not allowed in strict mode.",
      "b.ts(1,1): error TS2410: The 'with' statement is not supported. All symbols in a 'with' block will have type 'any'.",
      "b.ts(2,7): error TS7034: Variable 'v' implicitly has type 'any[]' in some locations where its type cannot be determined.",
      "c.ts(1,1): error TS2322: Type 'number' is not assignable to type 'any[]'.",
    ],
  },
  "a recursive comparison of types that an earlier comparison made": {
    files: {
      "a.ts": [
        "export type A = B[] | { k: B };",
        "export type B = C[] | { k: C };",
        "export type C = D[] | { k: D };",
        "export type D = number[] | number | { k: number };",
        "export type T = A[] | string | { k: A };",
        "export const x: T = [1, 'a'];",
        "declare const a: A;",
        "export const y: T = a;",
      ].join("\n"),
    },
    errors: [
      "a.ts(6,22): error TS2322: Type 'number' is not assignable to type 'A'.",
      "a.ts(6,25): error TS2322: Type 'string' is not assignable to type 'A'.",
      "a.ts(8,14): error TS2322: Type 'A' is not assignable to type 'T'.",
    ],
  },
  "a deep conditional type whose inner half the file of the alias instantiates": {
    files: {
      "t.ts": [
        'export type Deep<N extends 0[]> = N["length"] extends 70 ? "" : `a${Deep<[...N, 0]>}`;',
        `export const half: Deep<[${Array(35).fill(0)}]> = null!;`,
      ].join("\n"),
      "a.ts": 'import type { Deep } from "./t";\nexport const all: Deep<[]> = null!;\nmissing;\n',
    },
    options: { lib: ["es5"], skipLibCheck: true },
    errors: ["a.ts(3,1): error TS2304: Cannot find name 'missing'."],
  },
  "an array that aliases nest in each other more deeply than a comparison goes": {
    files: {
      "m0.ts": [
        "import type { A5, A9 } from './m1';",
        "export type A0 = readonly A7[] | (() => A0) | [A5, A1?];",
        "export type A2 = A5[] | { k: A7; l?: A0 };",
        "export type A3 = Array<A2> | (() => A9) | readonly A8[];",
        "export type A6 = A3[] | null;",
        "export type A7 = [A8] | number | [A2, A4?];",
        "export type A8 = readonly A0[] | { x: number };",
        "declare const c11: A9; const d11: A3 = c11;",
      ].join("\n"),
      "m1.ts": [
        "import type { A0, A2, A3, A6, A7, A8 } from './m0';",
        "export type A5 = A0[] | [A8, A8?] | [A5, A5?];",
        "export type A9 = A9[];",
        "declare let j102: A0; declare let l102: A6; j102 = l102; l102 = j102;",
        "declare const o107: A5[]; const p107: A7[] = o107;",
      ].join("\n"),
    },
    errors: [
      "m0.ts(2,52): error TS2304: Cannot find name 'A1'.",
      "m0.ts(6,39): error TS2304: Cannot find name 'A4'.",
      "m0.ts(8,30): error TS2322: Type 'A9' is not assignable to type 'A3'.",
      "m1.ts(4,45): error TS2322: Type 'A6' is not assignable to type 'A0'.",
      "m1.ts(4,58): error TS2322: Type 'A0' is not assignable to type 'A6'.",
      "m1.ts(5,33): error TS2322: Type 'A5[]' is not assignable to type 'A7[]'.",
    ],
  },
  "an error in a conditional type in a `@type` tag that two earlier files read, the first inside two messages": {
    files: {
      "b.js": [
        "import('./a1');",
        "import('./a2');",
        "/** @type {(X) extends infer U ? U : any} */",
        "exports.x = 1;",
        "/** @type {(typeof y) extends infer U ? U : any} */",
        "exports.y = 1;",
        "/** @type {(Z) extends infer U ? U : any} */",
        "exports.z = 1;",
      ].join("\n"),
      "a1.js": [
        "const b = require('./b');",
        ...Array.from(
          { length: 100 },
          (_, i) => `[${i}].map(x => ({ x, y: [x].filter(y => y > ${i}) })).map(x => x.y.length);`,
        ),
        "const { v } = () => class extends (function* () { yield [b.x, b.y]; }) {};",
      ].join("\n"),
      "a2.js": "const b = require('./b');\nb.x;\nb.y;\nb.z;\n",
    },
    options: { allowJs: true, checkJs: true },
    errors: [
      "a1.js(102,35): error TS2507: Type '() => Generator<any[], void, unknown>' is not a constructor function type.",
      "a1.js(102,9): error TS2339: Property 'v' does not exist on type '() => typeof (Anonymous class)'.",
      "b.js(5,20): error TS2304: Cannot find name 'y'.",
      "b.js(7,13): error TS2304: Cannot find name 'Z'.",
    ],
  },
  "defaults of type parameters that lead back to their own types": {
    files: {
      // A file comes after the ones that it imports, so `I` comes before `M` here,
      ...defaultsThatLeadBack(
        ["b", "c", "a"],
        ["export type M<T> = { [K in keyof T]: I } & { o: I };", "export type G<T> = T extends M<unknown> ? T : [T];"],
      ),
      // and after it here.
      ...defaultsThatLeadBack(
        ["x", "y", "z"],
        ["export type M<T> = (x: I) => T;", "export type G<T> = M<string> extends M<T> ? 1 : T;"],
      ),
    },
    errors: Array.from(
      { length: 8 },
      (_, i) => `x${i}.ts(2,24): error TS2716: Type parameter 'T' has a circular default.`,
    ),
  },
  "rings of type literals that are compared after a recursive alias of an array": {
    files: {
      "a.ts": [
        "type L = L[] | null;",
        "const l: L = [[null]];",
        "type A1 = { k: A2; v: any };",
        "type A2 = { k: A3; v: any };",
        "type A3 = { k: A1; v: number };",
        "type B1 = { k: B2; v: any };",
        "type B2 = { k: B3; v: any };",
        "type B3 = { k: B4; v: any };",
        "type B4 = { k: B1; v: string };",
        "declare const a: A1;",
        "const b: B1 = a;",
        "const c: L = [0];",
        "export {};",
      ].join("\n"),
    },
    errors: ["a.ts(12,15): error TS2322: Type 'number' is not assignable to type 'L'."],
  },
  "an array of a recursive alias that two files name": {
    files: {
      "m0.ts": [
        "import type { A5 } from './m2';",
        "export type A0 = A3[] | A5[];",
        "export type A2 = null | A2[];",
        "export type A3 = [A2, A0];",
        "export type A4 = A0[];",
      ].join("\n"),
      "m1.ts": [
        "import type { A2, A3, A4 } from './m0';",
        "import type { A5 } from './m2';",
        "export type A1 = A4[];",
        "const a: A5 = { k: [null as any as A3] };",
        "declare const b: A4[];",
        "const c: A2[] = b;",
      ].join("\n"),
      "m2.ts": [
        "import type { A0 } from './m0';",
        "import type { A1 } from './m1';",
        "export type A5 = { k: A5 } | number;",
        "declare const d: A1;",
        "const e: A0 = d;",
      ].join("\n"),
    },
    errors: [
      "m1.ts(4,17): error TS2322: Type 'A3[]' is not assignable to type 'A5'.",
      "m1.ts(6,7): error TS2322: Type 'A4[]' is not assignable to type 'A2[]'.",
      "m2.ts(5,7): error TS2322: Type 'A1' is not assignable to type 'A0'.",
    ],
  },
  "a function whose type predicate is needed to infer it, and which a later file calls": {
    files: {
      "l.ts": [
        "export const f3 = (a: number): number => a;",
        "export const f1 = (a: number) => (a ? 1 : f2(a));",
        "export function f0(a: number) { return f1(a) === 1; }",
        "f0(1);",
        "export const f2 = (a: number, b = f3(a), c = b) => c;",
        "",
      ].join("\n"),
      "main.ts": 'import { f2 } from "./l";\nf2();\n',
    },
    errors: [
      "l.ts(2,14): error TS7023: 'f1' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "l.ts(5,14): error TS7022: 'f2' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  },
  "a variable whose type is needed to infer the type predicate of the function that returns it": {
    files: {
      "g.ts": [
        "export const v = f4(0) ?? 1;",
        "export function f10(a: number) { return a ? v : {}; }",
        "f10(1);",
        "export const t = { k: f10, n: 1 } satisfies Record<string, unknown>;",
        "export const f8 = (a: number) => t.k(a);",
        "export const f4 = (a: number, b = f5(a), c = b) => c;",
        "declare const a5: number | undefined;",
        "export const f5 = (a: number): number | undefined => (a ? a5 : f5(a));",
        "",
      ].join("\n"),
      "main.ts": 'import { f8 } from "./g";\nf8(1).x.y;\n',
    },
    errors: [
      "g.ts(1,14): error TS7022: 'v' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "g.ts(1,18): error TS2448: Block-scoped variable 'f4' used before its declaration.",
      "g.ts(6,14): error TS7022: 'f4' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  },
  "a union with a member that can't be awaited, which an earlier file awaits without reporting it": {
    files: {
      "a.ts": "export async function run(): Partial<Promise<void>> | null {\n  return null;\n}\n",
      "main.ts": 'import { run } from "./a";\nexport const g = async () => run();\n',
    },
    errors: [
      "a.ts(1,30): error TS1064: The return type of an async function or method must be the global Promise<T> type. Did you mean to write 'Promise<null>'?",
    ],
  },
  "a union with a member that can't be awaited, which a later file awaits too": {
    files: {
      "a.ts": "export declare function run(): Partial<Promise<void>> | null;\n",
      "m.ts": `${statements}\nimport { run } from "./a";\nexport const g = async () => run();\n`,
      "z.ts": 'import { run } from "./a";\nexport async function h() { const x = await run(); return x; }\n',
    },
    errors: [
      "m.ts(3,18): error TS1058: The return type of an async function must either be a valid promise or must not contain a callable 'then' member.",
    ],
  },
  "a computed name whose type leads back to members that all have computed names": {
    files: {
      "a.ts": "export enum E { k }\nexport class C { [E.k]() {} }\n",
      "b.ts":
        'import { C } from "./a";\ndeclare module "./a" { interface C { [v]: any; [E.k]: number } }\nconst v = new C().p;\n',
    },
    errors: ["b.ts(3,19): error TS2339: Property 'p' does not exist on type 'C'."],
  },
  "a property of another type behind a computed name whose type leads back to the members": {
    files: {
      "a.ts": "export interface C { [Symbol.hasInstance]: any }\n",
      "b.ts":
        'import { C } from "./a";\ndeclare module "./a" { interface C { [v]: number; [Symbol.hasInstance]: number } }\nconst v = (null! as C).p;\n',
    },
    errors: ["b.ts(3,24): error TS2339: Property 'p' does not exist on type 'C'."],
  },
  "two properties behind a computed name whose type leads back to the members": {
    files: {
      "a.ts": "export interface C { [Symbol.hasInstance]: any }\n",
      "b.ts":
        'import { C } from "./a";\ndeclare module "./a" { interface C { [v]: number; [Symbol.iterator]: number } }\nconst v = (null! as C).p;\n',
      "c.ts": 'import { C } from "./a";\ndeclare module "./a" { interface C { [Symbol.iterator]: any } }\n',
    },
    errors: [
      "b.ts(3,24): error TS2339: Property 'p' does not exist on type 'C'.",
      "c.ts(2,38): error TS2717: Subsequent property declarations must have the same type.  Property '[Symbol.iterator]' must be of type 'number', but here has type 'any'.",
    ],
  },
  "a misplaced export that an earlier file reads through an import that adds no file": {
    files: {
      "a.tsx": "// @ts-ignore: no --jsx\nimport * as m from './b';\nm.default;\n",
      "b.tsx": "export {};\n{\n  export default (void (x.#p));\n}\n",
    },
    errors: [
      "b.tsx(3,25): error TS2304: Cannot find name 'x'.",
      "b.tsx(3,27): error TS18016: Private identifiers are not allowed outside class bodies.",
      "b.tsx(3,3): error TS1258: A default export must be at the top level of a file or module declaration.",
    ],
  },
  "a cycle through a type that isn't printed inside two messages": {
    files: {
      "a.ts":
        'import { list } from "./c";\nexport const object = { get first() { return list[0]; } };\nexport const other = { all: () => list };\n',
      "b.ts": 'import { object, other } from "./a";\nexport const wrong: { p: typeof other } = () => object;\n',
      "c.ts": `import { object } from "./a";\n${statements}\nexport const list = [1].map(() => new object().a);\n`,
    },
    errors: [
      "a.ts(2,29): error TS7023: 'first' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(2,14): error TS2322: Type '() => { readonly first: any; }' is not assignable to type '{ p: { all: () => any; }; }'.",
      "c.ts(3,14): error TS7022: 'list' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "c.ts(3,29): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "c.ts(3,39): error TS2351: This expression is not constructable.",
    ],
  },
  "functions in a cycle of a file that a later file reads first": {
    files: {
      "a.ts": `export const even = (n: number) => odd(n);\nfunction odd(n: number) { return other(n); }\nfunction other(n: number) { return n ? odd(n) : 1; }\n${statements}\n`,
      "b.ts":
        'import { even } from "./a";\nconst first = { get value() { return inner(); }, call: () => inner() };\nexport const outer = (n: number) => n ? first.value : first.call();\nconst second = { get value() { return even(1); }, call: (n: number) => outer(n) };\nconst inner = (n?: number) => n ? second.value : second.call(1);\n',
      "c.ts": 'import { outer } from "./b";\nexport const list = [outer];\n',
    },
    errors: [
      "a.ts(2,10): error TS7023: 'odd' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "a.ts(3,10): error TS7023: 'other' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(2,21): error TS7023: 'value' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(2,50): error TS7023: 'call' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(3,14): error TS7023: 'outer' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(4,51): error TS7023: 'call' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(5,7): error TS7023: 'inner' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  },
  "functions in a cycle of a file that an earlier and a later file read": {
    files: {
      "a.ts": `export const even = (n: number) => odd(n);\nfunction odd(n: number) { return other(n); }\nfunction other(n: number) { return n ? odd(n) : 1; }\n${statements}\n`,
      "c.ts":
        'import { even } from "./a";\nimport { zero } from "./z";\nexport const none = zero();\nconst first = { get value() { return inner(); }, call: () => inner() };\nexport const outer = (n: number) => n ? first.value : first.call();\nconst second = { get value() { return even(1); }, call: (n: number) => outer(n) };\nconst inner = (n?: number) => n ? second.value : second.call(1);\n',
      "d.ts": 'import { outer } from "./c";\nexport const list = [outer];\n',
      "z.ts":
        'import { even } from "./a";\nimport { outer } from "./c";\nexport const list = [outer];\nexport const one = even(1);\nexport const zero = () => 0;\n',
    },
    errors: [
      "a.ts(2,10): error TS7023: 'odd' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "a.ts(3,10): error TS7023: 'other' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "c.ts(4,21): error TS7023: 'value' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "c.ts(5,14): error TS7023: 'outer' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "c.ts(6,51): error TS7023: 'call' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "c.ts(7,7): error TS7023: 'inner' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
    ],
  },
  "a `this` parameter in the scope of a computed name that another file prints": {
    files: {
      "a.ts": 'import {} from "./b";\nexport class C {\n  [Symbol.iterator](this: {}) { this[k] }\n}\n',
      "b.ts": 'import { C } from "./a";\nconst c: { [P in keyof C]: C[P] } = 1;\n',
    },
    errors: [
      "a.ts(3,33): error TS7053: Element implicitly has an 'any' type because expression of type 'any' can't be used to index type '{}'.",
      "a.ts(3,38): error TS2304: Cannot find name 'k'.",
      "b.ts(2,7): error TS2322: Type 'number' is not assignable to type '{ [Symbol.iterator]: (this: {}) => void; }'.",
    ],
  },
  "an element read while the computed names of the object's members are bound": {
    files: {
      "a.ts": "interface C { k: any; [v]: number }\ndeclare const c: C;\nconst v = c[v];\n",
    },
    errors: [
      "a.ts(3,11): error TS7053: Element implicitly has an 'any' type because expression of type 'any' can't be used to index type 'C'.",
      "a.ts(3,13): error TS2448: Block-scoped variable 'v' used before its declaration.",
      "a.ts(3,7): error TS7022: 'v' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  },
  "an interface whose base type's members are bound again behind a computed name": {
    files: {
      "a.ts":
        "declare const s: unique symbol;\ninterface C { [s]: any; [v]: any }\ninterface D extends C {}\ndeclare const d: D;\nconst v = d.p;\n",
    },
    errors: [
      "a.ts(3,11): error TS2741: Property '[s]' is missing in type 'D' but required in type 'C'.",
      "a.ts(5,13): error TS2339: Property 'p' does not exist on type 'D'.",
    ],
  },
  "a missing property of a function that leads back to where it's read": {
    files: {
      "a.ts": 'import { count } from "./b";\nexport function load() { let item; item = count.total; return item; }\n',
      "b.ts": 'import { load } from "./a";\nexport function count() { return [load()]; }\n',
    },
    errors: ["a.ts(2,49): error TS2339: Property 'total' does not exist on type '() => any[]'."],
  },
  "a missing property of a function that leads back to the variable it's read for": {
    files: {
      "a.ts": 'import { count } from "./b";\nexport const first = count.first;\n',
      "b.ts":
        'import { total } from "./c";\nexport function count() { let n; if (Math.random()) { n = total!; } return { first: n }; }\n',
      "c.ts": 'import { first } from "./a";\nexport const total = first().total;\n',
    },
    errors: ["a.ts(2,28): error TS2339: Property 'first' does not exist on type '() => { first: any; }'."],
  },
  "an error as far into its file as a decorator that isn't allowed in another file": {
    files: {
      "a.ts": 'export const C = @decorate class {};\nimport "./b";\ndeclare function decorate(c: any): void;\n',
      "b.ts": 'export const one = 1, wrong: number = "";\nimport { C } from "./a";\nnew C();\n',
    },
    options: { experimentalDecorators: true },
    errors: [
      "a.ts(1,18): error TS1206: Decorators are not valid here.",
      "b.ts(1,23): error TS2322: Type 'string' is not assignable to type 'number'.",
    ],
  },
  "a getter that reads a property of what another one returns": {
    files: {
      "a.ts": `import { store } from "./store";\n${statements}\nexport const users = store({ getters: {\n  first() { return this.second.id; },\n  second() { return { id: 1 }; },\n} });\n`,
      "b.ts": 'import { users } from "./a";\nexport const second = users().second;\n',
      "store.ts": store,
    },
    errors: ["a.ts(4,32): error TS2339: Property 'id' does not exist on type '() => { id: number; }'."],
  },
  "a getter that spreads what another one returns": {
    files: {
      "a.ts": `import { store } from "./store";\n${statements}\nexport const users = store({ getters: {\n  first() { return { id: 1, ok: true, ...this.second }; },\n  second() { return { id: 1, ok: true }; },\n} });\n`,
      "b.ts": 'import { users } from "./a";\nexport const id: string = users().second.id;\n',
      "store.ts": store,
    },
    errors: ["b.ts(2,14): error TS2322: Type 'number' is not assignable to type 'string'."],
  },
  "a function whose parameter's default leads to another function that calls it": {
    files: {
      "a.ts": 'import { total } from "./b";\nexport class Cart { total() { return total(1); } }\n',
      "b.ts":
        'import { Cart } from "./a";\nexport const total = (n: number, all = prices(n) as any) => all;\nexport function prices(n: number, first = new Cart().total()) { return [first]; }\n',
    },
    errors: [
      "a.ts(2,21): error TS7023: 'total' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(2,14): error TS7022: 'total' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(3,17): error TS7023: 'prices' implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(3,35): error TS7022: 'first' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
    ],
  },
  "a variable whose type leads to itself through a call in an earlier file": {
    files: {
      "a.ts":
        'import type { First } from "./b";\nexport const db = { find(n: number) { return { id: n }; }, wrap(v: First) { return v; } };\n',
      "b.ts": `import { query } from "./lib";\nimport { db } from "./a";\n${statements}\nexport const first = query(o => { const row = db.find(o.input); return { row }; });\nexport type First = typeof first["output"];\n`,
      "lib.ts": "export declare function query<T>(f: (o: { input: number }) => T): { output: T };\n",
    },
    errors: [
      "a.ts(2,14): error TS7022: 'db' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(4,14): error TS7022: 'first' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(4,28): error TS7024: Function implicitly has return type 'any' because it does not have a return type annotation and is referenced directly or indirectly in one of its return expressions.",
      "b.ts(4,41): error TS7022: 'row' implicitly has type 'any' because it does not have a type annotation and is referenced directly or indirectly in its own initializer.",
      "b.ts(5,13): error TS2456: Type alias 'First' circularly references itself.",
    ],
  },
  "an import that keeps its type when the variable becomes any": {
    files: {
      "a.ts":
        'import "./b";\nimport { model, number, ref } from "./lib";\nexport const node = model({ id: number, next: ref(() => node) });\n',
      "b.ts": `import { node } from "./a";\nimport type { X } from "./c";\nimport type { IsAny } from "./lib";\n${statements}\nexport const value = node.type.id;\nexport const isAny: IsAny<typeof node> = false;\nexport const wrong: string = value;\n`,
      "c.ts": 'import { value } from "./b";\nexport const x = value;\nexport type X = typeof x;\n',
      "lib.ts": `export interface Type<O> { output: O }
export interface Model<S> { type: S }
export declare const number: Type<number>;
export declare function model<P extends Record<string, Type<any>>>(props: P): Model<{ [K in keyof P]: P[K]["output"] }>;
export declare function ref<T extends { type: any }>(f: () => T): Type<T["type"]>;
export type IsAny<T> = 0 extends 1 & T ? true : false;
`,
    },
    options: { noImplicitAny: false },
    errors: ["b.ts(7,14): error TS2322: Type 'number' is not assignable to type 'string'."],
  },
  "a cycle in a file that the last file of an import cycle imports": {
    files: {
      "a.ts":
        'import { b } from "./b";\nimport type { Outputs } from "./lib";\nimport { routes } from "./c";\nexport const a = () => (null! as Outputs<typeof routes>).list[0];\n',
      "b.ts": 'import { a } from "./a";\nexport const b = a();\nexport const wrong: string = b;\n',
      "c.ts":
        'import { type Outputs, query, router } from "./lib";\nexport const routes = router({ one: query(() => (null! as Outputs<typeof routes>).one), list: query(o => [o.input]) });\n',
      "lib.ts": `export interface Query<O> { output: O }
export interface Router<R> { routes: R }
export type Outputs<R> = R extends Router<infer Q> ? { [K in keyof Q]: Q[K] extends Query<infer O> ? O : never } : never;
export declare function query<O>(f: (o: { input: number }) => O): Query<O>;
export declare function router<R extends Record<string, Query<any>>>(r: R): Router<R>;
`,
    },
    options: { noImplicitAny: false },
    errors: [
      "b.ts(3,14): error TS2322: Type 'number' is not assignable to type 'string'.",
      "c.ts(2,83): error TS2339: Property 'one' does not exist on type '{}'.",
    ],
  },
  "a private property that's read by a later file's declaration that its own file gets to": {
    files: {
      "b.ts": `import { C } from "./a";
const read = new C()["read"];
export const late = new C()["unread"];
export interface Lazy { read: typeof read }
`,
      "a.ts": `import type { Lazy } from "./b";
export class C { private read = 1; private unread = 1; }
${statements}
export function f(lazy: Lazy): void { lazy.read; }
`,
    },
    options: { noUnusedLocals: true },
    errors: ["a.ts(2,44): error TS6133: 'unread' is declared but its value is never read."],
  },
  "variances that a file decides after an inference from a type that doubles": {
    files: {
      "first.ts": `${statements}\nexport {};\n`,
      "t.ts": `export interface Watch<T> { (x: { source: Source<(x: T) => void> }): any }
export interface Source<T> { set: (x: T) => void; sink: () => Sink<T> }
export class Sink<T> { value!: T; pipe(x: () => T): () => Source<(x: T) => void> { return null!; } }
`,
      "a.ts": `import { Sink } from "./t";
declare global {}
interface From<S extends unknown[], V> { next(v: V): From<[...S, ...S], V> }
interface To<S extends unknown[], V> { next(v: V): To<[...S, ...S], V> }
declare const from: From<[1], number>;
declare function f<V>(next: To<[1], V>["next"]): V;
f(from.next);
declare const sink: Sink<"">;
const wider: Sink<string> = sink;
`,
      "b.ts": `import { Watch } from "./t";
declare const watch: Watch<"">;
const narrower: Watch<never> = watch;
`,
    },
    options: { lib: ["es5"], skipLibCheck: true },
    errors: [
      `a.ts(9,7): error TS2322: Type 'Sink<"">' is not assignable to type 'Sink<string>'.`,
      `b.ts(3,7): error TS2322: Type 'Watch<"">' is not assignable to type 'Watch<never>'.`,
    ],
  },
  ...Object.fromEntries(
    ["this.x = false; this.x = null;", "[0].forEach(() => { this.x = false; });"].map(body => [
      `a loop that an earlier file gets to through a property, after ${body}`,
      {
        files: {
          "b.js": `import "./a";
/** @param {C} c */
export function get(c) { return c.x; }
export class C {
  constructor() { ${body} }
  /** @returns {void} */
  m(i = 0) {
    // @ts-ignore
    let a = [], b = [];
    let v;
    // @ts-ignore
    while (i++) { v = a[0]; b.push(a); a.push({ p: b[0] }); }
    this.x = () => b;
  }
}
`,
          "a.js": `import { C } from "./b";
${statements}
const x = new C().x;
/** @type {string} */
export const s = typeof x === "function" ? x()[0][0] : "";
`,
        },
        options: { lib: ["es5"], skipLibCheck: true, checkJs: true, strictPropertyInitialization: false },
        errors: [`a.js(5,14): error TS2322: Type '"" | { p: any[]; }' is not assignable to type 'string'.`],
      },
    ]),
  ),
  "a class that is only used by a type that an earlier file prints": {
    files: {
      "b.ts": `import "./a";\nclass L {}\n// @ts-ignore\nexport const f = (x: import("./missing").Box<L>) => x;\nclass Unused {}\n`,
      "a.ts": `import { f } from "./b";\n${statements}\n// @ts-expect-error\nexport const s: string = f;\n`,
    },
    options: { lib: ["es5"], skipLibCheck: true, noUnusedLocals: true },
    errors: ["b.ts(5,7): error TS6196: 'Unused' is declared but never used."],
  },
  "a misplaced export behind an @import": {
    files: {
      "a.js": `/** @import { B as A } from "./a" */\nif (1) export { No as B } from "./a";\n/** @type {typeof A} */ export let v;\n`,
    },
    options: { lib: ["es5"], skipLibCheck: true, checkJs: true },
    errors: [
      `a.js(2,17): error TS2305: Module '"./a"' has no exported member 'No'.`,
      "a.js(2,8): error TS1474: An export declaration can only be used at the top level of a module.",
    ],
  },
};

test.concurrent.each(Object.keys(programs))("%s", async name => {
  const { files, options, errors } = programs[name];
  using dir = tempDir("check-answers-at-every-thread-count", {
    "tsconfig.json": JSON.stringify({ compilerOptions: { ...compilerOptions, ...options }, files: Object.keys(files) }),
    ...files,
  });
  const check = async (threads: number) => {
    const command = [bunExe(), "check", "--no-pretty", `--threads=${threads}`, "-p", "."];
    const { stdout, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
    return {
      errors: stdout
        .split("\n")
        .filter(line => line.includes("error TS"))
        .sort(),
      exitCode,
    };
  };
  for (const threads of [1, 2, 4, 8, 2, 4, 8]) expect(await check(threads)).toEqual({ errors, exitCode: 1 });
});
