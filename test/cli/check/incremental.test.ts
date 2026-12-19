import { describe, expect, test } from "bun:test";
import { bunExe, isASAN, isDebug, isWindows, tempDir } from "harness";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { longLimit, spawn } from "../children";
import { env, linesOf, tsc } from "./differential";

type Files = Record<string, string>;
/** The new text, a replacement in the old one, or `null` to delete the file. */
type Edit = Record<string, string | [string, string] | null>;

const state = "tsconfig.bun-check.tsbuildinfo";
const config = (options: object = {}, rest: object = {}) =>
  JSON.stringify({
    compilerOptions: { incremental: true, lib: ["es5"], types: [], skipDefaultLibCheck: true, ...options },
    ...rest,
  });

function project(files: Files) {
  const dir = tempDir("check-incremental", { "tsconfig.json": config(), ...files });
  const cwd = String(dir);
  return {
    cwd,
    [Symbol.dispose]: () => dir[Symbol.dispose](),
    written: () => [...new Bun.Glob("**/*tsbuildinfo*").scanSync(cwd)].map(it => it.replaceAll("\\", "/")).sort(),
    edit(edit: Edit) {
      for (const [name, change] of Object.entries(edit)) {
        const path = join(cwd, name);
        mkdirSync(dirname(path), { recursive: true });
        if (change === null) rmSync(path);
        else if (typeof change === "string") writeFileSync(path, change);
        else {
          expect(readFileSync(path, "utf8")).toContain(change[0]);
          writeFileSync(path, readFileSync(path, "utf8").replace(...change));
        }
      }
    },
    check(...args: string[]) {
      return this.checkIn(".", ...args);
    },
    checkIn(directory: string, ...args: string[]) {
      return this.run(directory, "--incremental", ...args);
    },
    async run(directory: string, ...args: string[]) {
      const cwd = join(String(dir), directory);
      const cmd = [bunExe(), "check", "--timing", ...args];
      await using proc = spawn({ timeout: longLimit, cmd, cwd, env, stdout: "pipe", stderr: "pipe" });
      const [stdout, stderr, exitCode] = await Promise.all([proc.stdout.text(), proc.stderr.text(), proc.exited]);
      const timing = /(\d+) files loaded in \S+ (\d+) checked/.exec(stderr);
      if (!timing) throw new Error(stderr);
      const summary = stderr.slice(0, timing.index).replace(/ \[[\d.]+m?s\]/, "");
      const codes = stdout.match(/\bTS\d+/g) ?? [];
      return { output: { stdout, summary, exitCode }, codes, loaded: +timing[1], checked: +timing[2] };
    },
  };
}

/** A file whose error spells out the type of `expression`. */
const prints = (expression = "x", from = "./a") =>
  `import { x } from "${from}";\nexport const shown: never = ${expression};\n`;
/** With a file in between, because one that has errors is checked again whenever a file that it imports has other exports. */
const watched = (a: string, expression?: string): Files => ({
  "a.ts": a,
  "between.ts": `export { x } from "./a";\n`,
  "user.ts": prints(expression, "./between"),
});
const jsx = {
  "tsconfig.json": config({ jsx: "preserve" }),
  "jsx.d.ts": `declare namespace JSX { interface Element { e: 1 } interface IntrinsicElements { p: { id?: string } } }`,
};
/** `user.ts` has no error until `y` or `T` changes. */
const viaNamespace = (body: string): Files => ({
  "a.ts": `export const y = 1;\nexport type T = 1;\nexport declare function f(this: { y: 1 }, ...rest: any[]): void;`,
  "user.ts": `import * as ns from "./a";\nexport function g(): void { ${body} }`,
});
const dependency = {
  "node_modules/dep/package.json": `{ "types": "one.d.ts" }`,
  "node_modules/dep/one.d.ts": `export const x: 1;`,
  "node_modules/dep/two.d.ts": `export const x: 2;`,
  "user.ts": prints("x", "dep"),
};
/** Two files that see `b.ts` as one module, but don't agree on whether it has a default. The first one decides. */
const all = (from: string) =>
  `import * as ns from "${from}";\nexport const shown: never = null! as { [k in keyof typeof ns]: 1 };\n`;
const disagreeing: Files = {
  "tsconfig.json": config({ module: "esnext", moduleResolution: "bundler" }),
  "b.ts": `export const x = 1;\nexport default { y: 2 };`,
  "equals.ts": `import b = require("./b");\nimport other = require("./other");\nexport = b;`,
  "other.ts": `export const x = 1;`,
  "user1.ts": all("./b"),
  "user2.ts": all("./equals"),
};
const assignedFields = { "tsconfig.json": config({ useDefineForClassFields: false }) };
/** Like `viaNamespace`, but only `F` has a `this` parameter. */
const asserting = (body: string): Files => ({
  ...viaNamespace(`type F = (this: { y: 1 }, ...rest: any[]) => void; ${body}`),
  "a.ts": `export const y = 1;\nexport function f<T>(): void {}`,
});
/** The declaration file of `user.ts` has to name the type of `x`. */
const naming: Files = {
  "tsconfig.json": config({ declaration: true }),
  "user.ts": `import { x } from "./a";\nexport const v = x;`,
};
const nested = "./node_modules/one/node_modules/dep";
/** Only `a.ts`, from which `user.ts` imports no name, can give the type of `x` a portable name. */
const namedThrough = (a: string): Files => ({
  "tsconfig.json": config({ declaration: true, paths: { short: ["./a"] } }),
  "node_modules/one/node_modules/dep/index.d.ts": `export interface T { t: 1 }\nexport interface U {}`,
  "node_modules/one/index.d.ts": `export const x: import("dep").T;`,
  "a.ts": a,
  "user.ts": `import "short";\nimport { x } from "one";\nexport const v = x;`,
});
/** `S` is circular, and accepts anything, as long as `b.ts` gets to it before `c.ts` gets to `C`. */
const enteredFirst: Files = {
  "tsconfig.json": config({ skipLibCheck: true }),
  "t.d.ts": `export interface C { [k: string]: S }\nexport type S = keyof C;`,
  "a.ts": `import "./t";`,
  "b.ts": `import type { S } from "./t";\nlet s: S;`,
  "c.ts": `import type { C, S } from "./t";\ndeclare const c: C;\nc.x;\nconst s: S = true;`,
};
/** Whether `b.ts` has an error depends on which of the two interfaces is the first to be compared. */
const measuredFirst: Files = {
  "t.ts": `export interface Source<T> { set: (x: T) => void; sink: () => Sink<T> }
export interface Sink<T> { value: T; pipe(x: () => T): () => Source<(x: T) => void> }`,
  "a.ts": `import type { Source } from "./t";\nfunction f(it: Source<any>): Source<string> { return null!; }`,
  "b.ts": `import type { Sink } from "./t";\nfunction f(it: Sink<"">): Sink<string> { return it; }`,
};
/** Unless `b.ts` is checked first, its message is printed inside that of `a.ts`, and the errors of `expression` are discarded. */
const printedTwoDeep = (expression: string): Files => ({
  "a.ts": `import { g } from "./b";
const o = { m() { return ${expression}; } };
export const f = (a: typeof o) => o;
export const shown: never = [g()];`,
  "b.ts": `import { f } from "./a";\nexport function g() { return () => [1].map(f)[0]; }`,
});
/** Only the first to await `u` gets an error. */
const awaiting = (a: string, b = "await u;"): Files => ({
  "tsconfig.json": config({ lib: ["es2018"] }),
  "t.ts": `export declare const u: { then(): void } | string, v: { then(): void } | string;`,
  "a.ts": `import { u } from "./t";\nasync function* f() {\n${a}\n}`,
  "b.ts": `import { u } from "./t";\nasync function* f() {\n${b}\n}`,
});
/** Only the first `deep(true)` gets an error. */
const tooDeep = (a: string): Files => ({
  "t.ts": `type Deep<T, A = 0> = T extends A ? 1 : Deep<T, [A]>;\nexport declare function deep<T>(t: T): Deep<T>;`,
  "a.ts": `import { deep } from "./t";\n${a}`,
  "b.ts": `import { deep } from "./t";\ndeep(true);`,
});
/** In the first file, `flat(rows)` is a string only after something has asked for the iterator of a `string[]`. */
const flattens = `/// <reference lib="es2015.iterable" />
declare function flat<T>(rows: Iterable<Iterable<T>>): T;
declare const rows: string[][];`;

describe.concurrent("an edit that changes the errors of other files", () => {
  // prettier-ignore
  const edits: [string, Files, Edit][] = [
    ["an annotation", watched(`export declare const x: string;`), { "a.ts": ["string", "number"] }],
    ["an inferred return type", watched(`export function x() { return 1; }`), { "a.ts": ["1", `""`] }],
    ["the first `return`", watched(`export function x() { 1; }`), { "a.ts": ["1", "return null"] }],
    ["an arrow function that throws", watched(`export const x = () => { 1; };`), { "a.ts": ["1", "throw 1"] }],
    ["a declaration that isn't exported", watched(`const y = 1;\nconst z = [...[y]];\nexport const x = { ...{ z } };`), { "a.ts": ["1", `""`] }],
    ["a name with an escape", watched(`const y = 1;\nexport const x = \\u0079;`), { "a.ts": ["1", "2"] }],
    ["a name that isn't ASCII", watched(`const é = 1;\nexport const x = é;`), { "a.ts": ["1", "2"] }],
    ["a name that no longer hides a global", watched(`const NaN = "";\nexport const x = NaN;`), { "a.ts": [`const NaN = "";`, ""] }],
    ["a merged interface", watched(`interface I { a: 1 }\nexport declare const x: I;\ninterface I { b: 1 }`, "x.b"), { "a.ts": ["b: 1", "b: 2"] }],
    ["a property that the constructor assigns", watched(`export class x { p; constructor() { this.p = 1; } }`, "new x().p"), { "a.ts": ["1", `""`] }],
    ["a local of the constructor that a property names", { ...watched(`const y = 1;\nexport class x { p = y; constructor() { let y; } }`, "new x().p"), ...assignedFields }, { "a.ts": ["let y;", ""] }],
    ["a class in the constructor that a property's type names", { ...watched(`type T = 1;\nexport class x { p!: T; constructor() { class T {} } }`, "new x().p"), ...assignedFields }, { "a.ts": ["class T {}", ""] }],
    ["a property assigned to a function", watched(`export function x(): void {}\nx.p = 1;`, "x.p"), { "a.ts": ["1", `""`] }],
    ["a property that a body assigns to a function of its namespace", watched(`declare const g: any;\nexport function x(): void { g.p = 1; }\nexport namespace x { export function g() {} }`, "x.g.p"), { "a.ts": ["1", `""`] }],
    ["a narrowing at the top level", watched(`declare const y: 1 | 2;\nif (y === 1) throw 0;\nexport const x = y;`), { "a.ts": ["===", "!=="] }],
    ["an assignment in an annotated function", watched(`let y: 1 | 2 = 1;\nexport const x = () => y;\nfunction f(): void { y; }`), { "a.ts": ["{ y; }", "{ y = 2; }"] }],
    ["a variable that a namespace exports", watched(`let y: 1 | 2 = 1;\nexport const x = () => y;\ndeclare namespace N {}`), { "a.ts": ["{}", "{ export { y }; }"] }],
    ["the order of overloads", watched(`export declare function x(): 1;\nexport declare function x(): 2;\n`, "x()"), { "a.ts": `export declare function x(): 2;\nexport declare function x(): 1;\n` }],
    ["a statement before an implementation", watched(`export function x(): 1;\nexport function x(): any {}`), { "a.ts": ["\n", "\ntype T = 1;\n"] }],
    ["a statement before an implementation without a name", { ...watched(`export { default as x } from "./b";`), "b.ts": `export default function f(): 1;\nexport default function (): any {}` }, { "b.ts": ["\n", "\ntype T = 1;\n"] }],
    ["an export that is removed", watched(`export const x = 1, y = 1;`), { "a.ts": ["x = 1, ", ""] }],
    ["`export *`", { ...watched(`export * from "./b";`), "b.ts": `export const x = 1;` }, { "b.ts": ["1", "2"] }],
    ["`export type *`", { ...watched(`export * from "./b";`), "b.ts": `export const x = 1;` }, { "a.ts": ["*", "type *"] }],
    ["a member of a namespace import", { ...watched(`import * as b from "./b";\nexport const x = b.y;`), "b.ts": `export const y = 1;` }, { "b.ts": ["1", "2"] }],
    ["a module that is passed as `this`", { ...watched(`import * as b from "./b";\nexport const x = b.f().y;`), "b.ts": `export declare function f<T>(this: T): T;\nexport const y = 1;` }, { "b.ts": ["1", "2"] }],
    ["a module that an assertion makes `this`", { ...watched(`import * as b from "./b";\nexport const x = (b.f as <T>(this: T) => T)().y;`), "b.ts": `export function f() {}\nexport const y = 1;` }, { "b.ts": ["1", "2"] }],
    ["a namespace import that has another declaration", { ...watched(`import * as b from "./b";\nnamespace b.c {}\nexport const x = b.y;`), "b.ts": `export const y = 1;` }, { "b.ts": ["1", "2"] }],
    ["a member that only a body uses", viaNamespace(`ns.y satisfies 1;`), { "a.ts": ["1", "2"] }],
    ["a type that only a body uses", viaNamespace(`1 satisfies ns.T;`), { "a.ts": ["T = 1", "T = 2"] }],
    ["a namespace that a body destructures", viaNamespace(`const { y } = ns; y satisfies 1;`), { "a.ts": ["1", "2"] }],
    ["a namespace that a body spreads", viaNamespace(`({ ...ns }).y satisfies 1;`), { "a.ts": ["1", "2"] }],
    ["a namespace with an escape", viaNamespace(`n\\u0073.y satisfies 1;`), { "a.ts": ["1", "2"] }],
    ["a namespace that a body passes as `this`", viaNamespace(`(ns.f!) /**/ ();`), { "a.ts": ["1", "2"] }],
    ["a namespace that a tagged template passes as `this`", viaNamespace("ns.f``;"), { "a.ts": ["1", "2"] }],
    ["a namespace that an assertion in a body makes `this`", asserting(`(ns.f<1> as F)();`), { "a.ts": ["1", "2"] }],
    ["a namespace that `as` makes a decorator's `this`", asserting(`@(ns.f as F) class C {}`), { "a.ts": ["1", "2"] }],
    ["a namespace that `<T>` makes a decorator's `this`", asserting(`@(<F>ns.f) class C {}`), { "a.ts": ["1", "2"] }],
    ["a member to suggest", viaNamespace(`ns.value;`), { "a.ts": ["const y", "const valeu"] }],
    ["a namespace that only JSX uses", { "tsconfig.json": config({ jsx: "react" }), "a.ts": `export declare const createElement: any;\nexport namespace JSX { export interface IntrinsicElements { p: { id: 1 } } }`, "user.tsx": `import * as React from "./a";\n<p id={1} />;` }, { "a.ts": ["1", "2"] }],
    ["a missing member whose error prints the others", { "tsconfig.json": config({ module: "nodenext" }), "b.cts": `export const z = 1;`, "a.cts": `import { z } from "./b.cjs";\nexport const x = 0;\nexport const y = z;`, "user.mts": `import * as ns from "./a.cjs";\nns.x;` }, { "user.mts": ["ns.x", "ns.missing"] }],
    ["a member that only the declaration file uses", { "tsconfig.json": config({ declaration: true }), "node_modules/one/node_modules/dep/index.d.ts": `export interface T { t: 1 }\nexport interface U {}`, "node_modules/one/index.d.ts": `export const x: import("dep").T;`, "a.ts": `export { x } from "one";\nexport type { T } from "./node_modules/one/node_modules/dep";`, "user.ts": `import * as ns from "./a";\nexport const v = ns.x;` }, { "a.ts": ["T", "U"] }],
    ["`export {}` in a declaration file", { ...naming, "a.d.ts": `interface I {}\nexport const x: I;` }, { "a.d.ts": ["I;", "I;\nexport {};"] }],
    ["an alias that an exported alias leads through", { ...naming, "a.ts": `namespace N { export class C { private p = 1 } }\nnamespace O { export class C {} }\nexport declare const x: N.C;\nimport D = N.C;\nexport { D };` }, { "a.ts": ["= N", "= O"] }],
    ["an alias in a namespace that an exported alias leads through", { ...naming, "a.ts": `interface I {}\ninterface K {}\nexport declare const x: I;\ndeclare namespace N { export { I as J }; }\nexport import J = N.J;` }, { "a.ts": ["I as", "K as"] }],
    ["the import that a module exports a type by", namedThrough(`import type { T } from "${nested}";\nexport type { T };`), { "a.ts": ["T", "U as T"] }],
    ["a declaration that hides such an import", namedThrough(`import { T } from "${nested}";\nexport { T as V };`), { "a.ts": ["\n", "\nconst T = 1;\n"] }],
    ["an alias in another file that a module exports a type by", { ...namedThrough(`import { N } from "./b";\nexport import T = N.T;`), "b.ts": `import * as dep from "${nested}";\nexport namespace N { export import T = dep.T; }` }, { "b.ts": ["dep.T", "dep.U"] }],
    ["a misplaced export", watched(`export function x(): void { 1; }`), { "a.ts": ["1;", "export = 1;"] }],
    ["a misplaced import", watched(`namespace N { export type T = 1; }\nnamespace O { export type T = 2; }\nexport function x(): N.T { import N = O; throw 0; }`, "x()"), { "a.ts": ["import N = O;", ""] }],
    ["a circular default that an earlier file enters", { "a.ts": `import type { B } from "./b";\nexport interface A<T = B> { a: T }`, "b.ts": `import type { A } from "./a";\nexport interface B<U = A> { b: U }` }, { "a.ts": ["import", "\nimport"] }],
    ["an alias that is circular only if a later file enters it", { "a.ts": `export interface C { [k: string]: S }\nexport type S = keyof C;`, "b.ts": `import type { S } from "./a";\nexport const k: S = true;` }, { "b.ts": ["import", "\nimport"] }],
    ["such an alias in a file that isn't checked", { "tsconfig.json": config({ skipLibCheck: true }), "t.d.ts": `export interface C { [k: string]: S }\nexport type S = keyof C;`, "a.ts": `import type { C } from "./t";\ndeclare const c: C;\nc.x;`, "b.ts": `import type { S } from "./t";\nexport const k: S = true;` }, { "b.ts": ["import", "\nimport"] }],
    ["such an alias that is no longer entered first", enteredFirst, { "b.ts": ["let s: S;", ""] }],
    ["a deleted file that entered such an alias first", enteredFirst, { "b.ts": null }],
    ["a comparison that enters a cycle of variances elsewhere", measuredFirst, { "a.ts": ["return null!", "return it"] }],
    ["an import type", { ...watched(`export declare const x: import("./b").T;`), "b.ts": `export type T = 1;` }, { "b.ts": ["1", "2"] }],
    ["an import cycle", { ...watched(`import { z } from "./b";\nexport const y = 1;\nexport const x = z;`), "b.ts": `import { y } from "./a";\nexport const z = y;` }, { "a.ts": ["1", "2"] }],
    ["another import", { ...watched(`export { x } from "./b";`), "b.ts": `export const x = 1;`, "c.ts": `export const x = 2;` }, { "a.ts": ["./b", "./c"] }],
    ["a script", { ...watched(`export const x = y;`), "script.ts": `const y = 1;` }, { "script.ts": ["1", "2"] }],
    ["a script that declares a name again", { "a.ts": `const y = 1;`, "b.ts": `;` }, { "b.ts": `let y = 1;` }],
    ["a deleted script", { ...watched(`export const x = y;`), "script.ts": `const y = 1;` }, { "script.ts": null }],
    ["a type that `declare global` imports", { ...watched(`export const x = y;`), "g.ts": `import type { T } from "./t";\ndeclare global { const y: T }`, "t.ts": `export type T = 1;` }, { "t.ts": ["1", "2"] }],
    ["a module augmentation", { ...watched(`export interface I {}\nexport declare const x: I;`, "x.p"), "more.ts": `export {};\ndeclare module "./a" { interface I { p: 1 } }` }, { "more.ts": ["1", "2"] }],
    ["a JSON file", { ...watched(`import b from "./b.json";\nexport const x = b.p;`), "b.json": `{ "p": 1 }` }, { "b.json": ["1", "true"] }],
    ["a JSDoc comment", { "tsconfig.json": config({ allowJs: true }), "a.js": `/** @type {1} */\nexport let x;`, "user.ts": prints() }, { "a.js": ["1", "2"] }],
    ["a component that can return null", { ...jsx, "a.tsx": `export function x(a: 1) { return <p />; }`, "user.ts": prints() }, { "a.tsx": ["return", "if (a) return null; return"] }],
    ["an enum that hides the namespace of a component's elements", { ...jsx, "a.tsx": `declare namespace React.JSX { interface Element { e: 2 } interface IntrinsicElements { p: {} } }\nexport function x() { return <p />; }`, "user.ts": prints("x().e") }, { "a.tsx": ["return", "enum React {} return"] }],
    ["a file that was missing", watched(`export { x } from "./b";`), { "b.ts": `export const x = 1;` }],
    ["a deleted file", { ...watched(`export { x } from "./b";`), "b.ts": `export const x = 1;` }, { "b.ts": null }],
    ["a file that hides a directory", { "tsconfig.json": config({}, { files: ["user.ts"] }), "a/index.ts": `export const x = 1;`, "user.ts": prints() }, { "a.ts": `export const x = 2;` }],
    ["an installed package", { "user.ts": prints("x", "dep") }, dependency],
    ["a file of a package", dependency, { "node_modules/dep/one.d.ts": ["1", "3"] }],
    ["the package.json of a package", dependency, { "node_modules/dep/package.json": ["one", "two"] }],
    ["the only condition that a package exports a file for", { ...dependency, ...watched(`export { x } from "dep";\nimport("dep");`), "tsconfig.json": config({ module: "nodenext", lib: ["es5", "es2015.promise"] }), "node_modules/dep/package.json": `{ "exports": { "require": "./one.js" } }` }, { "node_modules/dep/package.json": ["require", "import"] }],
    ["a file of a package that becomes a root", { "tsconfig.json": config({ rewriteRelativeImportExtensions: true }, { files: ["user.ts"] }), "node_modules/dep/a.ts": `export const x = 1;`, "user.ts": `export { x } from "dep/a.ts";` }, { "tsconfig.json": [`"user.ts"`, `"user.ts", "node_modules/dep/a.ts"`] }],
    ["the type of the project's package", { ...watched(`export const x = 1;`), "tsconfig.json": config({ module: "nodenext" }), "package.json": "{}" }, { "package.json": `{ "type": "module" }` }],
    ["an extended configuration", { "tsconfig.json": config({}, { extends: "./base.json" }), "base.json": "{}", "a.ts": `export function f(a) {}` }, { "base.json": `{ "compilerOptions": { "strict": false } }` }],
    ["`paths` of an extended configuration", { "tsconfig.json": config({}, { extends: "./base.json" }), "base.json": `{ "compilerOptions": { "paths": { "it": ["./one"] } } }`, "one.ts": `export const x = 1;`, "two.ts": `export const x = 2;`, "user.ts": prints("x", "it") }, { "base.json": ["one", "two"] }],
    ["the directory that `paths` is relative to", { "tsconfig.json": config({}, { extends: "./base.json" }), "base.json": `{ "extends": "./one/paths.json" }`, "one/paths.json": `{ "compilerOptions": { "paths": { "it": ["./a"] } } }`, "two/paths.json": `{ "compilerOptions": { "paths": { "it": ["./a"] } } }`, "one/a.ts": `export const x = 1;`, "two/a.ts": `export const x = 2;`, "user.ts": prints("x", "it") }, { "base.json": ["one", "two"] }],
    ["`exclude` of an extended configuration", { "tsconfig.json": config({}, { extends: "./base.json" }), "base.json": `{ "exclude": ["user.ts"] }`, "a.ts": `export const x = 1;`, "user.ts": prints() }, { "base.json": "{}" }],
    ["the place of related information", watched(`export function x(a: 1): void {}`, "x()"), { "a.ts": ["export", "\n\nexport"] }],
    ["a name to suggest", { "a.ts": `export const other = 1;`, "b.ts": `export { value } from "./a";` }, { "a.ts": ["other", "valeu"] }],
    ["an error that an earlier file reports", { "a.ts": `class B { f = () => {}; }\nclass D extends B {}`, "b.ts": `interface D { f(): void }` }, { "b.ts": ["interface", "\ninterface"] }],
    ["`@ts-nocheck` in the file of such an error", { "0.ts": ";", "a.ts": `enum E { a }`, "b.ts": `// @ts-nocheck\nenum E { b }` }, { "b.ts": ["@ts-nocheck", ""] }],
    ["a name in an import type that only an earlier file resolves", { "t.ts": `export type Id<T> = T;`, "a.ts": `export function f(): void { 1; }`, "b.ts": `type G<T> = import("./t").Id<{ a: Missing; t: T }>;` }, { "a.ts": ["1;", "let g: G<1>;"] }],
    ["the last use of a name in an import type", { "tsconfig.json": config({ noUnusedLocals: true }), "t.ts": `export type Id<T> = T;`, "a.ts": `import "./b";\ninterface I {}\nexport type G = import("./t").Id<{ a: I }>;`, "b.ts": `import type { G } from "./a";\nexport function f(g: G): void { g.a; }` }, { "b.ts": ["g.a", "g"] }],
    ["a name in a `with` that only an earlier file resolves", { "a.ts": `export function f(): void { 1; }`, "b.ts": `with ({}) { var v = missing; }` }, { "a.ts": ["1", "v"] }],
    ["an error that a message in a message would lead to", printedTwoDeep("Math.abs(null)"), { "a.ts": ["import", "\nimport"] }],
    ["a name that a message in a message would lead to", printedTwoDeep("missing"), { "a.ts": ["import", "\nimport"] }],
    ["an error that is reported once", { "a.ts": `type A = { [K in "a"]: B[K & keyof B] };\ndeclare const a: A;\na.a;`, "b.ts": `type B = { [K in "a"]: A[K & keyof A] };\ndeclare const b: B;\nb.a;` }, { "a.ts": ["a.a;", ""] }],
    ["an awaited union that another file awaits too", { "t.ts": `export declare const u: { then(): void } | string;`, "a.ts": `import { u } from "./t";\nexport async function f() { await u; }`, "b.ts": `import { u } from "./t";\nexport async function g() { await u; }` }, { "a.ts": ["await u", "u"] }],
    ["an error that a directive suppresses in the file that reports it", { "t.ts": `export type A = { [K in "a"]: B[K & keyof B] };\nexport type B = { [K in "a"]: A[K & keyof A] };`, "a.ts": `import type { A } from "./t";\ndeclare const a: A;\n// @ts-ignore\na.a;`, "b.ts": `import type { A } from "./t";\ndeclare const b: A;\nb.a;` }, { "a.ts": ["\na.a;", ""] }],
    ["a union that another file yields too", awaiting("yield u;", "yield u;"), { "a.ts": ["yield u", "u"] }],
    ["a union that is awaited without an error", awaiting(`(async () => "") satisfies () => Promise<typeof u>;`), { "a.ts": ["Promise<typeof u>", "unknown"] }],
    ["another union under a directive", awaiting("// @ts-ignore\nawait u;"), { "a.ts": ["{ u }", "{ v as u }"] }],
    ["one of two limits under directives", tooDeep(`// @ts-ignore\ndeep("");\n// @ts-ignore\ndeep(true);`), { "a.ts": ["deep(true);", ""] }],
    ["a limit that another type reaches", tooDeep("deep(true);"), { "a.ts": ["true", `""`] }],
    ["a body that decides an inference in the first file", watched(`${flattens}\nfunction f(): void { rows[0][Symbol.iterator](); }\nexport const x = flat(rows);`), { "a.ts": ["[Symbol.iterator]()", ""] }],
    ["a user that would decide an inference in the first file", { "a.ts": `${flattens}\nexport const x = flat(rows);`, "user.ts": `import { x } from "./a";\n[""][Symbol.iterator]();\nx;` }, { "user.ts": ["x;", "x.length;"] }],
    ["a file that a reference names", { "tsconfig.json": config({ composite: true }), "a.ts": `/// <reference path="./b.ts" />\nexport const a = 1;`, "b.ts": `export const b = 1;`, "c.ts": `export const c = 1;` }, { "a.ts": ["a = 1", "a: string = 1"] }],
    ["a file outside the list of a composite project", { "tsconfig.json": config({ composite: true }, { files: ["a.ts"] }), "a.ts": `export const a = 1;`, "b.ts": `export const b = 1;` }, { "a.ts": `import "./b";\nexport const a = 1;` }],
    ["a second copy of a package", { "node_modules/one/node_modules/dep/package.json": `{ "name": "dep", "version": "1.0.0" }`, "node_modules/one/node_modules/dep/index.d.ts": `export const x: 1;`, "node_modules/one/index.d.ts": `export { x } from "dep";`, "node_modules/two/node_modules/dep/package.json": `{ "name": "dep", "version": "1.0.0" }`, "node_modules/two/node_modules/dep/index.d.ts": `export const x: 1;`, "node_modules/two/index.d.ts": `export { x } from "dep";`, "user.ts": `import { x as a } from "one";\nimport { x as b } from "two";\nexport const shown: never = [a, b];` }, { "node_modules/one/node_modules/dep/index.d.ts": ["1", "2"] }],
    ["another import that decides whether a module has a default", { ...disagreeing, "user1.ts": prints("x", "./b") }, { "user1.ts": all("./b") }],
    ["an import that no longer decides whether a module has a default", disagreeing, { "user1.ts": prints("x", "./b") }],
    ["a file that another one decides for whether a module has a default", disagreeing, { "user2.ts": ["never", "1"] }],
    ["a file that begins to ask whether a module has a default", { ...disagreeing, "user1.ts": `import * as ns from "./b";\nns.x;` }, { "user1.ts": all("./b") }],
    ["such a file that reads a private member of a file that also changes", { ...disagreeing, "tsconfig.json": config({ module: "esnext", moduleResolution: "bundler", noUnusedLocals: true }), "a1.ts": `import "./user1";\nexport class C { private p = 1 }`, "a2.ts": `import "./user2";\nexport class C { private p = 1 }`, "user1.ts": `// @ts-nocheck\nimport * as ns from "./b";\nimport { C } from "./a1";\nnew C();`, "user2.ts": `import { C } from "./a2";\nnew C().p;\n${all("./equals")}` }, { "a1.ts": ["1 }", "2 }"], "user1.ts": `import { C } from "./a1";\nnew C().p;\n${all("./b")}` }],
    ["an `export =` of a module that other files import", { ...disagreeing, "equals.ts": disagreeing["equals.ts"].replace("= b", "= other"), "user0.ts": all("./equals") }, { "equals.ts": ["export = other", "export = b"] }],
    ["an `export =` that becomes that of another module", { ...disagreeing, "user0.ts": all("./equals") }, { "equals.ts": ["export = b", "export = other"] }],
    ["another file that decides whether a module has a default", disagreeing, { "user0.ts": all("./equals") }],
    ["a deleted file that decided whether a module has a default", disagreeing, { "user1.ts": null }],
    ["an import of a CommonJS module in another format", { ...disagreeing, "tsconfig.json": config({ module: "nodenext" }), "equals.ts": "", "package.json": `{ "type": "commonjs" }`, "user1.ts": "export {};", "user2.ts": all("./b.js"), "user0.mts": prints("x", "./b.js") }, { "user0.mts": all("./b.js") }],
    ["the last error before those of declarations", { "tsconfig.json": config({ declaration: true }), "a.ts": `export const a: 1 = 2;`, "b.ts": `export const C = class { private p = 1 };` }, { "a.ts": ["2", "1"] }],
  ];
  test.each(edits)("%s", async (_, files, edit) => {
    using it = project(files);
    const before = await it.check("--pretty");
    expect(it.written()).toEqual([state]);
    it.edit(edit);
    const [after, full] = [await it.check("--pretty"), await it.check("--pretty", "--force")];
    expect(full.output.stdout).not.toBe(before.output.stdout);
    expect(after.output).toEqual(full.output);
  });

  test("the last import through a link", async () => {
    using it = project({
      ...naming,
      "node_modules/.store/node_modules/dep/index.d.ts": `export interface T { t: 1 }`,
      "a.ts": `export declare const x: import("./node_modules/.store/node_modules/dep").T;`,
      "b.ts": `import "dep";`,
    });
    symlinkSync(join(it.cwd, "node_modules/.store/node_modules/dep"), join(it.cwd, "node_modules/dep"), "junction");
    expect((await it.check()).codes).toEqual([]);
    it.edit({ "b.ts": ["dep", "./node_modules/.store/node_modules/dep"] });
    expect((await it.check()).codes).toEqual(["TS2883"]);
  });
});

describe.concurrent("an edit that no other file is checked for", () => {
  // prettier-ignore
  const edits: [string, string, [string, string]][] = [
    ["an annotated function", `export function x(): number { return 1; }`, ["1", "missing"]],
    ["a method that returns nothing", `export class x { m() { 1; } }`, ["1", "missing"]],
    ["a constructor", `export class x { p: number; constructor() { this.p = 1; } }`, ["1", "missing"]],
    ["a constructor with a local that has a property's name", `export class x { p = 0; constructor() { const p = 1; } }`, ["1", "missing"]],
    ["a body that assigns a property to its own function", `export function x(): void { const f = () => {}; f.p = 1; }`, ["1", "missing"]],
    ["a component", `export const x = () => { return <p id="" />; };`, [`""`, "{missing}"]],
    ["another export", `export const x = 0;\nexport const y = 1;`, ["1", "missing"]],
    ["a new export", `export const x = 0;`, [";", ";\nexport const y = missing;"]],
    ["a declaration beside `declare global`", `declare global { var g: 0 }\nexport const x = 0;\nconst y = 1;`, ["1", "missing"]],
  ];
  test.each(edits)("%s", async (_, text, edit) => {
    using it = project({ ...jsx, "a.tsx": text, "b.ts": `import { x } from "./a";\nexport const b = x;` });
    const before = await it.check();
    expect(before).toMatchObject({ codes: [], checked: 3 });
    it.edit({ "a.tsx": edit });
    expect(await it.check()).toMatchObject({ codes: ["TS2304"], checked: 1, loaded: before.loaded - 1 });
  });

  test("a new import, beside a file that imports second copies of packages", async () => {
    const names = Array.from({ length: 12 }, (_, i) => `dep${i}`);
    const imports = `import "./one";\nimport "./two";\n`;
    const files: Files = { "tsconfig.json": config({}, { files: ["a.ts"] }), "a.ts": imports };
    for (const directory of ["one", "two"]) {
      files[`${directory}/index.ts`] = names.map(name => `import "${name}";`).join("\n");
      for (const name of names) {
        files[`${directory}/node_modules/${name}/package.json`] = JSON.stringify({ name, version: "1.0.0" });
        files[`${directory}/node_modules/${name}/index.d.ts`] = "export {};";
      }
    }
    using it = project(files);
    expect(await it.check("--threads=1")).toMatchObject({ codes: [] });
    // The specifiers are interned in another order, as they are in any two runs on several threads.
    it.edit({ "a.ts": `let ${names.toReversed().join(", ")};\n${imports}import "./one/index";` });
    expect(await it.check("--threads=1")).toMatchObject({ checked: 1 });
  });
});

describe.concurrent("a schema", () => {
  const files = {
    "tsconfig.json": config({ lib: ["esnext"] }, { files: ["user.ts"] }),
    "a.proto": `syntax = "proto3";\nimport "b.proto";\nmessage A { B b = 1; }\n`,
    "b.proto": `syntax = "proto3";\nmessage B { string text = 1; }\n`,
    "user.ts": `import type { A } from "./a.proto";\nexport type T = A;\n`,
  };
  const broken: Edit = { "a.proto": ["B b", "Missing b"] };

  test("isn't loaded again without a change", async () => {
    using it = project(files);
    const first = await it.check();
    expect(first.output.exitCode).toBe(0);
    expect(await it.check()).toEqual({ ...first, loaded: 0, checked: 0 });
  });

  // The times of a file are trusted once it's two seconds old, as the one behind the link is.
  test.skipIf(isWindows)("keeps its error until the schema that it imports is there", async () => {
    using it = project({
      "tsconfig.json": config({ lib: ["esnext"], preserveSymlinks: true }, { files: ["user.ts"] }),
      "user.ts": `import type { Outer } from "./a.proto";\nexport type T = Outer;\n`,
    });
    symlinkSync(join(import.meta.dir, "../../js/bun/resolve/proto/proto3.proto"), join(it.cwd, "a.proto"));
    const first = await it.check();
    expect(first.output.stdout).toContain("is not defined");
    expect(await it.check()).toEqual({ ...first, loaded: 0, checked: 0 });
    it.edit({
      "shared/forwards.proto": `syntax = "proto3";\npackage fixture.shared;\nmessage Point {}\nenum Unit { A = 0; }\n`,
    });
    expect((await it.check()).output).toMatchObject({ stdout: "", exitCode: 0 });
  });

  test.each<[string, Edit]>([
    ["nothing imports it any more", { "user.ts": `export {};` }],
    ["it gets a declaration file", { "a.proto.d.ts": `export type A = 1;` }],
  ])("has no error once %s", async (_, edit) => {
    using it = project(files);
    await it.check();
    it.edit({ ...broken, ...edit });
    expect((await it.check()).output).toMatchObject({ stdout: "", exitCode: 0 });
  });

  test("gives way to a new declaration file", async () => {
    using it = project(files);
    await it.check();
    it.edit({ "a.proto.d.ts": `export {};` });
    expect((await it.check()).codes).toEqual(["TS2305"]);
  });

  test("comes back without a declaration file that the program doesn't have", async () => {
    using it = project({ ...files, "a.proto.ts": `export {};`, "a.proto.d.ts": `export {};` });
    expect((await it.check()).codes).toEqual(["TS2305"]);
    it.edit({ "a.proto.d.ts": null });
    expect((await it.check()).codes).toEqual([]);
  });
});

describe.concurrent("a checkout at another path", () => {
  /** Checks `files` in `one`, copies that directory to `to`, and checks the copy. */
  async function copied(files: Files, { to = "deeper/two", edit = {} as Edit, args = [] as string[] } = {}) {
    const all = Object.entries({ "tsconfig.json": config(), "other.ts": "export {};", ...files });
    using it = project(Object.fromEntries(all.map(([name, text]) => [`one/${name}`, text])));
    await it.checkIn("one", ...args);
    cpSync(join(it.cwd, "one"), join(it.cwd, "copy"), { recursive: true });
    cpSync(join(it.cwd, "copy"), join(it.cwd, to), { recursive: true });
    it.edit(edit);
    const result = await it.checkIn(to, ...args);
    expect(await it.checkIn(to, ...args)).toMatchObject({ output: result.output, loaded: 0 });
    expect(result.output).toEqual((await it.checkIn(to, ...args, "--force")).output);
    return result;
  }
  const uses = (from: string) => `import { x } from "${from}";\nexport const y: 1 = x;`;
  const a = `export const x = 1;`;

  test.each(["two", "deeper/one", "one/.worktrees/two"])("nothing is checked again in %s", async to => {
    const options = { outDir: "out", rootDirs: ["."], paths: { "@/*": ["./*"], "~/*": ["${configDir}/*"] } };
    const files = {
      ...dependency,
      "tsconfig.json": config(options),
      "package.json": "{}",
      "user.ts": uses("dep"),
      "a.ts": a,
      "b.ts": uses("@/a"),
      "c.ts": uses("~/a"),
    };
    expect(await copied(files, { to })).toMatchObject({ codes: [], checked: 0 });
  });

  test.each(["-b", "-p"])("with references and %s", async flag => {
    const files = {
      "lib/tsconfig.json": config({ composite: true, outDir: "out" }),
      "lib/a.ts": a,
      "app/tsconfig.json": config({}, { references: [{ path: "../lib" }] }),
      "app/user.ts": uses("../lib/a"),
    };
    expect(await copied(files, { args: [flag, "app"] })).toMatchObject({ codes: [], checked: 0 });
  });

  // On Windows the drive letter would be in the middle of the old path.
  test.skipIf(isWindows)("the old path ends with the new one", async () => {
    using it = project({ "a.ts": a, "user.ts": uses("./a") });
    using outer = project({});
    cpSync(it.cwd, join(outer.cwd, it.cwd), { recursive: true });
    await outer.checkIn(it.cwd);
    cpSync(join(outer.cwd, it.cwd, state), join(it.cwd, state));
    expect(await it.check()).toMatchObject({ codes: [], checked: 0 });
  });

  test("an absolute path in an option isn't taken for a name", async () => {
    using it = project({ "tsconfig.json": config({ types: undefined }, { extends: "./base.json" }), "dep.d.ts": "" });
    it.edit({ "base.json": config({ types: [join(it.cwd, "dep").replaceAll("\\", "/")] }) });
    expect(await it.check()).toMatchObject({ codes: [] });
    it.edit({ "base.json": config({ types: ["dep"] }) });
    expect(await it.check()).toMatchObject({ codes: ["TS2688"] });
  });

  test("with imports that disagree on whether a module has a default", async () => {
    // `equals.ts` and the two users have errors.
    expect(await copied(disagreeing)).toMatchObject({ checked: 3 });
    const edit = { "deeper/two/user1.ts": prints("x", "./b") };
    expect(await copied(disagreeing, { edit })).toMatchObject({ checked: 5 });
  });

  test("with a package that both find in the same place", async () => {
    const files = { "../node_modules/dep/index.d.ts": a, "user.ts": uses("dep") };
    expect(await copied(files)).toMatchObject({ codes: [], checked: 0 });
  });

  const schemas = {
    "tsconfig.json": config({ lib: ["esnext"] }),
    "a.proto": `syntax = "proto3";\nimport "b.proto";\nmessage A { B b = 1; }\n`,
    "b.proto": `syntax = "proto3";\nmessage B { string text = 1; }\n`,
    "user.ts": `import type { A } from "./a.proto";\nexport const text: NonNullable<A["b"]>["text"] = "";\n`,
  };

  test("an edit of a schema that another imports", async () => {
    expect(await copied(schemas)).toMatchObject({ codes: [] });
    const edit: Edit = { "deeper/two/b.proto": ["string", "int32"] };
    expect(await copied(schemas, { edit })).toMatchObject({ codes: ["TS2322"] });
  });

  test("a mistake in a schema has the new path", async () => {
    const files = { ...schemas, "b.proto": schemas["b.proto"].replace("string", "Missing") };
    const { output } = await copied(files);
    expect(output.stdout).toMatch(/^b\.proto\(2,13\): error.*is not defined/m);
    expect(output.exitCode).toBe(1);
  });

  test("an edit checks what it affects", async () => {
    const edit: Edit = { "deeper/two/a.ts": ["1", "2"] };
    expect(await copied({ "a.ts": a, "user.ts": uses("./a") }, { edit })).toMatchObject({
      codes: ["TS2322"],
      checked: 2,
    });
  });

  test("a message has the new path", async () => {
    const { output, checked } = await copied({ "a.ts": a, "user.ts": `import * as ns from "./a";\nns.missing;` });
    expect(output.stdout).toContain("/deeper/two/a");
    expect(checked).toBe(1);
  });

  test("an import that names the old directory", async () => {
    expect(await copied({ "a.ts": a, "user.ts": uses("../one/a") })).toMatchObject({ codes: ["TS2307"], checked: 1 });
  });

  test("a package above the new directory", async () => {
    const files = { "../node_modules/dep/index.d.ts": a, "user.ts": uses("dep") };
    const edit = { "deeper/node_modules/dep/index.d.ts": `export const x = 2;` };
    expect(await copied(files, { edit })).toMatchObject({ codes: ["TS2322"], checked: 2 });
  });

  test("a package that's loaded from both directories", async () => {
    const files = {
      "node_modules/dep/index.d.ts": `export class C { private p; }`,
      "user.ts": `import { C } from "dep";\nimport { C as D } from "../one/node_modules/dep";\nexport const c: C = new D();`,
    };
    expect(await copied(files, { to: "two" })).toMatchObject({ codes: ["TS2322"] });
  });
});

describe.concurrent("the saved state", () => {
  const files = watched(`export const x = 1;`);

  test("without a change nothing is loaded, and the errors and the exit code are the same", async () => {
    using it = project(watched(`export function x(a: { b: { c: 1 } }): void {}`, "x({ b: {} as { c: 2 } })"));
    const first = await it.check("--pretty");
    expect(first).toMatchObject({ checked: 3, output: { exitCode: 1 } });
    utimesSync(join(it.cwd, "a.ts"), 1, 1);
    expect(await it.check("--pretty")).toEqual({ ...first, loaded: 0, checked: 0 });
    expect(await it.check("--pretty", "--force")).toEqual(first);
  });

  test("an edit right after a check that keeps the size and the modification time is noticed", async () => {
    using it = project(files);
    const path = join(it.cwd, "a.ts");
    await it.check();
    const { mtime } = statSync(path);
    it.edit({ "a.ts": ["1", "2"] });
    utimesSync(path, mtime, mtime);
    expect((await it.check()).output.stdout).toContain("Type '2'");
  });

  test("it outlasts a syntax error", async () => {
    using it = project(files);
    const first = await it.check();
    it.edit({ "a.ts": ["1", ""] });
    const [broken, full] = await Promise.all([it.check(), it.check("--incremental", "false")]);
    expect(broken).toMatchObject({ codes: ["TS1109"], output: full.output });
    it.edit(files);
    expect(await it.check()).toEqual({ ...first, loaded: 0, checked: 0 });
  });

  test.each<[string, (bytes: Buffer) => Uint8Array | string]>([
    ["empty", () => ""],
    ["cut off", bytes => bytes.subarray(0, -20)],
    ["altered", bytes => bytes.fill("X", bytes.indexOf("not assignable"), bytes.indexOf("assignable"))],
  ])("it's replaced if it's %s", async (_, damage) => {
    using it = project(files);
    const first = await it.check();
    writeFileSync(join(it.cwd, state), damage(readFileSync(join(it.cwd, state))));
    expect(await it.check()).toEqual(first);
    expect((await it.check()).checked).toBe(0);
  });

  test("an edit is appended, and is checked again if that was cut off", async () => {
    using it = project(files);
    const saved = () => readFileSync(join(it.cwd, state));
    await it.check();
    const first = saved();
    it.edit({ "a.ts": ["1", "2"] });
    const edited = await it.check();
    expect(saved().subarray(0, first.length)).toEqual(first);
    expect(await it.check()).toEqual({ ...edited, loaded: 0, checked: 0 });
    writeFileSync(join(it.cwd, state), saved().subarray(0, -1));
    expect(await it.check()).toEqual(edited);
    expect(await it.check()).toEqual({ ...edited, loaded: 0, checked: 0 });
  });

  const off = { incremental: undefined };
  test.each<[object, string[], string[]]>([
    [off, [], []],
    [off, ["-i"], [state]],
    [off, ["-b"], []],
    [off, ["-b", "-i"], [state]],
    [{}, [], []],
    [{}, ["-b"], []],
    [{}, ["--force"], []],
    [{ ...off, composite: true }, [], []],
    [{ ...off, composite: true }, ["-i"], [state]],
    [{ ...off, tsBuildInfoFile: "info" }, [], []],
    [{}, ["--incremental", "false"], []],
    [{}, ["-i", "a.ts"], []],
    [{ outDir: "out/deep" }, ["-i"], [`out/deep/${state}`]],
    [{ tsBuildInfoFile: "cache/app.tsbuildinfo" }, ["-i"], ["cache/app.bun-check.tsbuildinfo"]],
    [{ tsBuildInfoFile: "a.ts" }, ["-i"], ["a.ts.bun-check.tsbuildinfo"]],
  ])("%j with %j writes %j", async (options, args, written) => {
    using it = project({ "a.ts": `export {};`, "tsconfig.json": config(options) });
    expect((await it.run(".", ...args)).codes).toEqual([]);
    expect(it.written()).toEqual(written);
  });

  test("TS5033 if it can't be written", async () => {
    using it = project({ ...files, "out": "", "tsconfig.json": config({ outDir: "out" }) });
    expect((await it.check()).codes).toEqual(["TS5033", "TS2322"]);
  });

  test.each([[[]], [["-b"]]])("without --incremental, %j checks every file and reads nothing", async args => {
    using it = project({
      "history.ts": `export class Entry {
  constructor(readonly position: number) {}
}
export function record(count: number) {
  const entries = [];
  let current = undefined;
  while (entries.length < count) {
    entries.unshift(current);
    current = new Entry(entries.length);
  }
  return entries;
}`,
      "user.ts": `import { record } from "./history";\nexport const none: undefined[] = record(3);`,
    });
    const first = await it.run(".", ...args);
    expect(first).toMatchObject({ codes: ["TS2322"], checked: 2, output: { exitCode: 1 } });
    expect(await it.run(".", ...args)).toEqual(first);
    it.edit({ "user.ts": ["record(3);", "record(3); // edited"] });
    expect(await it.run(".", ...args)).toEqual(first);
    expect(it.written()).toEqual([]);

    await it.check(...args);
    expect(it.written()).toEqual([state]);
    it.edit({ "user.ts": ["// edited", "// edited again"] });
    expect(await it.run(".", ...args)).toEqual(first);
  });

  describe.each<object>([
    { tsBuildInfoFile: "info\0" },
    { tsBuildInfoFile: "cache/deep\0/info" },
    { outDir: "out\0" },
    ...(isWindows ? [{ tsBuildInfoFile: "info:stream" }] : []),
  ])("nothing is written for the invalid path of %j", options => {
    const entries = [...Object.keys(files), "tsconfig.json"].sort();

    test("TS5033 with incremental", async () => {
      using it = project({ ...files, "tsconfig.json": config(options) });
      const { codes, output } = await it.check();
      expect(readdirSync(it.cwd).sort()).toEqual(entries);
      expect(codes).toEqual(["TS5033", "TS2322"]);
      expect(output.stdout).toContain(".bun-check.tsbuildinfo': EINVAL");
    });

    test("no error without --incremental", async () => {
      using it = project({ ...files, "tsconfig.json": config(options) });
      const { codes } = await it.run(".", "-b");
      expect(readdirSync(it.cwd).sort()).toEqual(entries);
      expect(codes).toEqual(["TS2322"]);
    });
  });

  test.skipIf(isWindows)("its name can have a colon, except on Windows", async () => {
    using it = project({ ...files, "tsconfig.json": config({ tsBuildInfoFile: "info:app" }) });
    expect((await it.check()).codes).toEqual(["TS2322"]);
    expect(it.written()).toEqual(["info:app.bun-check.tsbuildinfo"]);
  });

  test("-b and a plain check don't share one", async () => {
    using it = project({
      "tsconfig.json": `{ "files": [], "references": [{ "path": "lib" }] }`,
      "lib/tsconfig.json": config({ composite: true, module: "commonjs" }),
      "lib/a.ts": `export const require = 1;`,
    });
    expect((await it.check()).codes).toEqual([]);
    expect((await it.check("-b")).codes).toEqual(["TS2441"]);
    expect((await it.check()).codes).toEqual([]);
  });

  test("a project that is only read keeps none", async () => {
    using it = project({
      "tsconfig.json": config({ incremental: undefined }, { references: [{ path: "lib" }] }),
      "a.ts": `export { b } from "./lib/b";`,
      "lib/tsconfig.json": config({ composite: true, outDir: "dist" }),
      "lib/b.ts": `export const b = 1;`,
    });
    expect((await it.check()).codes).toEqual([]);
    expect(it.written()).toEqual([state]);
  });

  test("a project with thousands of files checks only the edited one", async () => {
    const many: Files = Object.fromEntries(
      Array.from({ length: 2100 }, (_, i) => [`f${i}.ts`, `export const v${i} = ${i};`]),
    );
    using it = project({ ...many, ...files });
    expect((await it.check()).checked).toBe(2103);
    it.edit({ "f7.ts": ["v7 =", `v7: string =`] });
    const [after, full] = [await it.check(), await it.check("--force")];
    expect(after).toMatchObject({ output: full.output, checked: 1 });
  });

  test("a missing reference in another file doesn't make it load every file", async () => {
    using it = project({
      "globals.d.ts": `/// <reference path="./missing.d.ts" />\ndeclare const g: 1;`,
      "a.ts": `export function f(): number { return 1; }`,
      "b.ts": `export const b = 1;`,
    });
    const before = await it.check();
    expect(before.codes).toEqual(["TS6053"]);
    it.edit({ "a.ts": ["1", "2"] });
    expect(await it.check()).toMatchObject({ output: before.output, checked: 1, loaded: before.loaded - 1 });
  });

  test("a file that uses only other exports isn't checked, even with a namespace import or an error", async () => {
    using it = project({
      "a.ts": `export const x = 0;\nexport function f(): void {}\nexport const y = 1;`,
      "namespace.ts": `import * as a from "./a";\na.f();\nexport const x = a.x;`,
      "wrong.ts": prints(),
    });
    const { output } = await it.check();
    it.edit({ "a.ts": ["1", "2"] });
    expect(await it.check()).toMatchObject({ output, checked: 1 });
  });

  test("a circularity that the last check met doesn't take a full check", async () => {
    using it = project({
      "a.ts": `export function r(n: number) { return n ? [r(n - 1)] : 0; }`,
      "b.ts": `import { r } from "./a";\nr(1);`,
      "c.ts": `export {};`,
    });
    const { output } = await it.check();
    expect(output.stdout).toContain("TS7023");
    it.edit({ "b.ts": ["r(1)", "r(2)"] });
    expect(await it.check()).toMatchObject({ output, checked: 1 });
  });

  test("a limit that the last check reached doesn't take a full check", async () => {
    using it = project(tooDeep("// @ts-expect-error\ndeep(true);"));
    expect((await it.check()).codes).toEqual([]);
    it.edit({ "a.ts": ["import", "\nimport"] });
    expect(await it.check()).toMatchObject({ codes: [], checked: 1 });
  });

  test("what only another export or an importer leads to isn't loaded", async () => {
    using it = project({
      "tsconfig.json": config({}, { files: ["main.ts", "user.ts"] }),
      "main.ts": `import "./sibling";\nimport "./user";`,
      "sibling.ts": `export {};`,
      "user.ts": prints("x", "./all"),
      "all.ts": `export * from "./a";`,
      "a.ts": `import { used } from "./used";\nimport { near } from "./near";\nexport const x = used;\nexport const y = near;`,
      "used.ts": `export const used = 1;`,
      "near.ts": `export { far as near } from "./far";`,
      "far.ts": `export const far = 2;`,
    });
    const { output, loaded } = await it.check();
    it.edit({ "user.ts": ["= x;", "= x; // edited"] });
    expect(await it.check()).toMatchObject({ output, checked: 1, loaded: loaded - 2 });
  });

  test("only the first file of the whole program stops an inference through a nested type", async () => {
    using it = project({
      "a.ts": `export {};`,
      "b.ts": `interface Tray<T> { get(): T }
interface Crate<T> { get(): T }
declare function open<T>(crate: Crate<Crate<T>>): T;
declare const tray: Tray<Tray<string>>;
export function f(): void { open(tray).length; "old"; }`,
      "c.ts": `export {};`,
      "d.ts": `export {};`,
    });
    const before = await it.check();
    expect(before.codes).toEqual([]);
    it.edit({ "b.ts": ["old", "new"] });
    expect(await it.check()).toMatchObject({ codes: [], checked: 1, loaded: before.loaded - 1 });
    it.edit({ "a.ts": null });
    expect((await it.check()).codes).toEqual(["TS2571"]);
  });

  /** Keeps a file's check busy, so that other threads get to its imports first. */
  const busy = Array.from({ length: isDebug ? 100 : 2000 }, (_, i) => `[${i}].map(it => it);`).join("\n");

  test("a private member that only a later file reads stays unused", async () => {
    using it = project({
      "tsconfig.json": config({ noUnusedLocals: true }, { files: ["later.ts"] }),
      "later.ts": `import "./one";\nimport "./two";\nimport { C } from "./a";
const read = new C()["secret"];
export interface Lazy { read: typeof read }`,
      "one.ts": `export {};`,
      "two.ts": `export {};`,
      "a.ts": `import type { Lazy } from "./later";
export declare const lazy: Lazy;
export class C { private secret = 1; }
export function f(): void { "old"; ${busy} }`,
    });
    const { output, codes } = await it.check("--threads=4");
    expect(codes).toEqual(["TS6133"]);
    it.edit({ "a.ts": ["old", "new"] });
    expect(await it.check("--threads=4")).toMatchObject({ output, checked: 1 });
  });

  // The check of `user.ts` never asks for the members of `Lazy`.
  test("what other threads infer for the edited file changes no error, and has no other file checked", async () => {
    const chain = Array.from({ length: 20 }, (_, i) => [
      `v${i + 1}.ts`,
      `import { v as below } from "./v${i}";\nexport const v = (() => ({ ...below, last: ${i} as const }))();`,
    ]);
    using it = project({
      ...Object.fromEntries(chain),
      "tsconfig.json": config({ lib: ["es5", "es2015.promise"] }),
      "v0.ts": `export const v = { first: "" };`,
      "wrong.ts": `declare const u: { then(): void } | string;
const cycle = [cycle];
async function awaited() { return await u; }
const ring = () => [ring()];
const arrow = async () => await u;
export interface Lazy { cycle: typeof cycle; awaited: typeof awaited; ring: typeof ring; arrow: typeof arrow }`,
      "user.ts": `import { v } from "./v20";
import type { Lazy } from "./wrong";
export declare const lazy: Lazy;
${busy}
export const shown: never = v.first;`,
    });
    await it.check("--threads=4");
    it.edit({ "user.ts": ["v.first", "v"] });
    const [after, full] = [await it.check("--threads=4"), await it.check("--threads=4", "--force")];
    expect(full.codes).toEqual(expect.arrayContaining(["TS2322", "TS7022", "TS7023", "TS1320"]));
    expect(after).toMatchObject({ output: full.output, checked: 1 });
  });

  // Creating a link takes a privilege on Windows.
  test.skipIf(isWindows)("a link in its place isn't written through", async () => {
    using it = project({ ...files, "precious.txt": "kept" });
    symlinkSync("precious.txt", join(it.cwd, state));
    await it.check();
    expect(readFileSync(join(it.cwd, "precious.txt"), "utf8")).toBe("kept");
    expect((await it.check()).checked).toBe(0);
  });

  test("--listFiles lists the files that aren't checked again", async () => {
    using it = project(files);
    const first = await it.check("--listFiles");
    expect(await it.check("--listFiles")).toEqual({ ...first, checked: 0 });
  });

  test.skipIf(!tsc)("tsc reports the same in the same directory, and neither discards the other's", async () => {
    using it = project(files);
    for (const [edit, checked] of [
      [{}, 3],
      [{}, 0],
      [{ "a.ts": ["1", "2"] }, 3],
    ] as [Edit, number][]) {
      it.edit(edit);
      const expected = await linesOf([tsc!, "--noEmit", "--pretty", "false"], it.cwd, it.cwd);
      const theirs = readFileSync(join(it.cwd, "tsconfig.tsbuildinfo"), "utf8");
      expect(await it.check()).toMatchObject({ checked, output: { stdout: expected.join("\n") + "\n" } });
      expect(readFileSync(join(it.cwd, "tsconfig.tsbuildinfo"), "utf8")).toBe(theirs);
    }
  });
});

test.concurrent("a project is checked again only if the declarations of its reference change", async () => {
  using it = project({
    "tsconfig.json": `{ "files": [], "references": [{ "path": "app" }] }`,
    "lib/tsconfig.json": config({ composite: true }),
    "lib/a.ts": `export function x() { return 1; }`,
    "lib/b.ts": `export const y = 1;`,
    "app/tsconfig.json": config({}, { references: [{ path: "../lib" }] }),
    "app/user.ts": prints("x()", "../lib/a"),
    "app/other.ts": `export { y } from "../lib/b";`,
  });
  const { output } = await it.check("-b");
  expect(it.written()).toEqual([`app/${state}`, `lib/${state}`]);
  it.edit({ "lib/a.ts": ["1", "2"] });
  expect(await it.check("-b")).toMatchObject({ output, checked: 1 });
  it.edit({ "lib/a.ts": ["2", `""`] });
  expect((await it.check("-b")).output).toEqual({ ...output, stdout: output.stdout.replace("number", "string") });
});

test.concurrent("a file with several references and many imports stays unchanged from run to run", async () => {
  const index = "node_modules/dep/index.d.ts";
  const files: Files = { "tsconfig.json": config({ skipLibCheck: true }), [index]: "" };
  for (const name of "abcd") {
    files[`node_modules/dep/${name}.d.ts`] = `export {};`;
    files[index] += `/// <reference path="${name}.d.ts" />\n`;
  }
  for (let i = 1; i <= 100; i++) {
    files[`node_modules/dep/m${i}.d.ts`] = `export const v${i}: number;`;
    files[index] += `export { v${i} } from "./m${i}";\n`;
    files[`user${i}.ts`] = `import { v${i} } from "dep";\nexport const own${i} = v${i};\n`;
  }
  using it = project(files);
  expect((await it.check()).codes).toEqual([]);
  // The order of the map of imports differs from run to run.
  for (let i = 1; i <= (isDebug || isASAN ? 3 : 20); i++) {
    it.edit({ [`user${i}.ts`]: files[`user${i}.ts`] + "// comment" });
    expect((await it.check()).checked).toBe(1);
  }
});
