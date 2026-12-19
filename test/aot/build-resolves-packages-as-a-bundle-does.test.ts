// Which file of a package an executable holds, and what a name that stands for no module does, with `compile: { aot: true }` and without `aot`: build-both-ways.ts.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { buildBothWays } from "./build-both-ways";
import { run } from "./harness/run";
import { test } from "./supported";

const both = {
  "node_modules/both/package.json": `{ "name": "both", "version": "1.0.0", "main": "./lib/umd/main.js", "module": "./lib/esm/main.js", "types": "./lib/main.d.ts" }`,
  "node_modules/both/lib/main.d.ts": `export declare function which(): string;`,
  "node_modules/both/lib/esm/main.js": `import { name } from "./name.js";\nexport function which() { return name; }`,
  "node_modules/both/lib/esm/name.js": `export const name = "module";`,
  "node_modules/both/lib/umd/main.js": `(function (factory) {
  if (typeof module === "object" && typeof module.exports === "object") {
    var v = factory(require, exports);
    if (v !== undefined) module.exports = v;
  } else if (typeof define === "function" && define.amd) define(["require", "exports"], factory);
})(function (require, exports) {
  "use strict";
  Object.defineProperty(exports, "__esModule", { value: true });
  exports.which = function () { return "main"; };
});`,
};

function packageAndChain(name: string, length: number) {
  const files: Record<string, string> = {
    [`node_modules/${name}/package.json`]: `{ "name": "${name}", "version": "1.0.0", "main": "./main.mjs", "module": "./module.mjs" }`,
    [`node_modules/${name}/main.mjs`]: `import text from "./words.txt" with { type: "text" };
(globalThis.seen ??= []).push(text === "words" ? "text" : "path");`,
    [`node_modules/${name}/module.mjs`]: `(globalThis.seen ??= []).push("module");`,
    [`node_modules/${name}/words.txt`]: "words",
    [`${name}${length}.mjs`]: `import path from "./node_modules/${name}/words.txt" with { type: "file" };
(globalThis.seen ??= []).push(path === "words" ? "text" : "path");`,
  };
  for (let at = 1; at < length; at++) files[`${name}${at}.mjs`] = `import "./${name}${at + 1}.mjs";`;
  return files;
}

buildBothWays("compile/aot/which file of a package", {
  'import of a package with "main" and "module"': {
    files: {
      "main.ts": `import { which } from "both";
console.log(which(), (await import("both")).which());`,
      ...both,
    },
    prints: "module module\n",
  },
  'require of a package with "main" and "module"': {
    files: {
      "main.ts": `const { which } = require("both") as typeof import("both");
console.log(which());`,
      ...both,
    },
    prints: "main\n",
  },
  // The program holds the package once: "main", since something requires it.
  "both in one program": {
    files: {
      "main.ts": `import { which } from "both";
import { required } from "./required.cjs";
console.log(which(), required());`,
      "required.cjs": `exports.required = () => require("both").which();`,
      ...both,
    },
    prints: "main main\n",
  },
  // A build without `aot` gives both imports the "main" of one of the packages. `bun main.ts` gives each its own.
  'two packages with one file in "module", and something requires both': {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import { name as one } from "one";
import { name as two } from "two";
import { required } from "./required.cjs";
console.log(one, two, (await import("two")).name, ...required());`,
      "required.cjs": `exports.required = () => [require("one").name, require("two").name];`,
      "node_modules/one/package.json": `{ "name": "one", "version": "1.0.0", "main": "./main.js", "module": "../shared.mjs" }`,
      "node_modules/one/main.js": `exports.name = "one";`,
      "node_modules/two/package.json": `{ "name": "two", "version": "1.0.0", "main": "./main.js", "module": "../shared.mjs" }`,
      "node_modules/two/main.js": `exports.name = "two";`,
      "node_modules/shared.mjs": `export const name = "shared";`,
    },
    differs: { stdout: "one two two one two\n" },
  },
  // The path of a file is that file. A build without `aot` gives the import of the package the same file.
  'an import of a package, and an import of the file in its "module"': {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import { which } from "both";
import { which as whichFile } from "./node_modules/both/lib/esm/main.js";
import { required } from "./required.cjs";
console.log(which(), whichFile(), required());`,
      "required.cjs": `exports.required = () => require("both").which();`,
      ...both,
    },
    differs: { stdout: "main module main\n" },
  },
  // The first load of a file decides its type. The "main" imports the file sooner than the end of the chain does. A build without `aot` gives each import its own type.
  'a file that the "main" of a package imports as text, and the end of a chain of files as a path': {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import "./requires.mjs";
import "one";
import "./one1.mjs";
import "./two1.mjs";
import "two";
import "./three1.mjs";
import "three";
console.log(...globalThis.seen);`,
      "requires.mjs": `globalThis.required = () => [require("one"), require("two"), require("three")];`,
      ...packageAndChain("one", 5),
      ...packageAndChain("two", 5),
      ...packageAndChain("three", 4),
    },
    differs: { stdout: "text text text text text text\n" },
  },
  'a package with "module" alone, and one with "main" alone': {
    files: {
      "main.ts": `import { a } from "only-module";
import { b } from "only-main";
console.log(a, b, require("only-module").a, require("only-main").b);`,
      "node_modules/only-module/package.json": `{ "name": "only-module", "version": "1.0.0", "module": "./esm.js", "types": "./index.d.ts" }`,
      "node_modules/only-module/index.d.ts": `export declare const a: string;`,
      "node_modules/only-module/esm.js": `export const a = "a";`,
      "node_modules/only-main/package.json": `{ "name": "only-main", "version": "1.0.0", "main": "./cjs.js", "types": "./index.d.ts" }`,
      "node_modules/only-main/index.d.ts": `export declare const b: string;`,
      "node_modules/only-main/cjs.js": `exports.b = "b";`,
    },
    prints: "a b a b\n",
  },
});

buildBothWays("compile/aot/a file of the `files` option", {
  "an import that spells its key, from another folder": {
    files: {
      "main.ts": `import { table } from "./deep/er/reader";
console.log(JSON.stringify(await table()));`,
      "deep/er/reader.ts": `export function table(): Promise<unknown> {
  // @ts-ignore
  return import("generated-table.ts").then(module => module.default).catch(() => null);
}`,
    },
    options: `files: { "generated-table.ts": "export default { made: 'by the build' };" }`,
    prints: `{"made":"by the build"}\n`,
  },
  "the same import without the file": {
    files: {
      "main.ts": `// @ts-ignore
console.log(await import("generated-table.ts").then(module => module.default).catch(() => null));`,
    },
    prints: "null\n",
  },
  "a key that is also the name of a package": {
    files: {
      "main.ts": `import { from } from "shadowed.js";
console.log(from);`,
      "node_modules/shadowed.js/package.json": `{ "name": "shadowed.js", "version": "1.0.0", "main": "./index.js", "types": "./index.d.ts" }`,
      "node_modules/shadowed.js/index.d.ts": `export declare const from: string;`,
      "node_modules/shadowed.js/index.js": `exports.from = "the package";`,
    },
    options: `files: { "shadowed.js": "export const from = 'the files option';" }`,
    prints: "the files option\n",
  },
});

const exportedAndStored = `export let b = 2;
export function read() { return exports.b; }
export function store(value) { exports.b = value; }`;
const caught = `let thrown;
try {
  store(3);
} catch (error) {
  thrown = error.name + ": " + error.message;
}`;

buildBothWays("compile/aot/`exports` in an ES module, where one build alone would say otherwise", {
  // The declaration is the export. `exports.b` reads it, and a store through `exports` fails as a store on a namespace object does.
  "a store to a name that the file exports by a declaration, read through the namespace": {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import * as declared from "./declared.js";
const { read, store } = declared;
${caught}
console.log(thrown, declared.b, read(), Object.keys(declared).sort().join());`,
      "declared.js": exportedAndStored,
    },
    prints: "TypeError: Attempted to assign to readonly property. 2 2 b,read,store\n",
  },
  "the same store, read by the names alone": {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import { b, read, store } from "./declared.js";
${caught}
console.log(thrown, b, read());`,
      "declared.js": exportedAndStored,
    },
    prints: "TypeError: Attempted to assign to readonly property. 2 2\n",
  },
  // A build with `aot` folds no `typeof exports` of a file that stores to `exports` or calls `eval`. The answer stays "undefined", as
  // the other build folds it, though the file has an object of its own for `exports` by then.
  "`typeof exports` in a file that stores to `exports`": {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import { seen } from "./replaced.js";
console.log(seen);`,
      "replaced.js": `export const a = 1;
if (a) exports = { b: 2 };
export const seen = [typeof exports, exports.b].join();`,
    },
    prints: "undefined,2\n",
  },
  "`typeof exports` and `typeof module` in a file that calls `eval` and holds `exports`": {
    files: {
      "main.ts": `import "./imports.mjs";`,
      "imports.mjs": `import { seen, two } from "./evaluated.js";
console.log(seen, two);`,
      "evaluated.js": `export const a = 1;
export const two = eval("a + 1");
const object = exports;
export const seen = [typeof exports, typeof module, typeof object].join();`,
    },
    prints: "undefined,undefined,object 2\n",
  },
  // CommonJS that is written in TypeScript has `export` too, so a build without `aot` folds no `typeof exports` of a TypeScript file,
  // and there the name is the namespace object of the file. A build with `aot` answers "undefined", as `bun run` does.
  "`typeof exports` in a TypeScript file with `export`": {
    files: {
      "main.ts": `import { kind, guarded, held } from "./checks";
console.log(kind, guarded, held);`,
      "checks.ts": `export const kind = typeof exports;
export let guarded = "not taken";
if (typeof exports !== "undefined") guarded = "taken";
const object: unknown = exports;
export const held = typeof object;`,
    },
    prints: "object taken object\n",
    differs: { stdout: "undefined not taken object\n" },
  },
  // A call of `module.require` is a call of `require` and no use of `module` as an object: a build with `aot` gives the file no
  // object for the name and no TS100107, and the file that is required is part of the program.
  "`module.require()` in a file with `export`": {
    files: {
      "main.ts": `import { constantPath } from "./m.mjs";
console.log(constantPath());`,
      "m.mjs": `export function constantPath() {
  return module.require("./c.cjs");
}`,
      "c.cjs": `module.exports = "from cjs";`,
    },
    prints: "from cjs\n",
  },
  "the same call, beside a name that is stored in `exports`": {
    files: {
      "main.ts": `import { load, loaded } from "./stores.js";
console.log(load() === loaded, loaded.from);`,
      "stores.js": `export const load = () => module.require("./c.cjs");
exports.loaded = module.require("./c.cjs");`,
      "c.cjs": `exports.from = "from cjs";`,
    },
    prints: "true from cjs\n",
  },
});

const outcome = `function outcome(error) { return error.name + " " + error.code; }`;

buildBothWays("compile/aot/a name with node: that stands for no module", {
  "behind a test of the run time": {
    files: {
      "main.ts": `import { byVariable, byProperty, byTypeof } from "./backend.js";
console.log(await byVariable(), await byProperty(), await byTypeof());`,
      "backend.js": `var isBun = typeof process !== "undefined" && typeof process.versions === "object" && process.versions !== null && typeof process.versions.bun === "string";
export async function byVariable() { if (isBun) return "bun"; return await import("node:no-such-module"); }
export async function byProperty() { if (typeof process !== "undefined" && "bun" in process.versions) return "bun"; return require("node:no-such-module"); }
export async function byTypeof() { if (typeof Bun === "undefined") return await import("node:no-such-module"); return "bun"; }`,
    },
    prints: "bun bun bun\n",
  },
  "where the line runs": {
    files: {
      "main.ts": `import { imported, required, made } from "./backend.js";
console.log(await imported(), required(), made());`,
      "backend.js": `import { createRequire } from "node:module";
${outcome}
const requireModule = createRequire(import.meta.url);
export async function imported() { try { return await import("node:no-such-module"); } catch (error) { return outcome(error); } }
export function required() { try { return require("node:no-such-module"); } catch (error) { return outcome(error); } }
export function made() { try { return requireModule("node:no-such-module"); } catch (error) { return outcome(error); } }`,
    },
  },
});

const storesInExports = (typed: boolean) => `export const on${typed ? ": boolean" : ""} = true;
class NodeWallet {
  kind = "node";
}
if (on) {
  exports.Wallet = NodeWallet;
  module.exports.count = 1;
}
export function later()${typed ? ": void" : ""} {
  exports.late = "late";
}`;
const readsStoredNames = (specifier: string) => `import * as all from "${specifier}";
import { Wallet, count, later } from "${specifier}";
const kind: string = new Wallet().kind;
console.log(typeof Wallet, kind, count, all.late);
later();
console.log(all.late, Object.keys(all).sort().join());`;

// The importer is a strict TypeScript file. A name that a file stores in `exports` is an export of it for the checker too, and its type is `any`.
buildBothWays("compile/aot/a name stored in `exports` of an ES module, imported by a TypeScript file", {
  "from a TypeScript file": {
    files: { "main.ts": readsStoredNames("./typed"), "typed.ts": storesInExports(true) },
    prints: "function node 1 undefined\nlate Wallet,count,late,later,on\n",
  },
  "from a JavaScript file of the program": {
    files: { "main.ts": readsStoredNames("./plain.js"), "plain.js": storesInExports(false) },
    prints: "function node 1 undefined\nlate Wallet,count,late,later,on\n",
  },
  'from the "module" file of a package without types': {
    files: {
      "main.ts": `import * as all from "untyped";
import { Wallet, which } from "untyped";
console.log(new Wallet().kind, which, typeof all.Wallet, Object.keys(all).sort().join());`,
      "node_modules/untyped/package.json": `{ "name": "untyped", "version": "1.0.0", "main": "./cjs.js", "module": "./esm.js" }`,
      "node_modules/untyped/cjs.js": `exports.which = "main";`,
      "node_modules/untyped/esm.js": `import { isBrowser } from "./common.js";
export * from "./common.js";
if (!isBrowser) {
  exports.Wallet = require("./wallet.js").default;
}`,
      "node_modules/untyped/common.js": `export const which = "module";
export const isBrowser = typeof window !== "undefined";`,
      "node_modules/untyped/wallet.js": `export default class NodeWallet { kind = "node"; }`,
    },
    prints: "node module function Wallet,isBrowser,which\n",
  },
});

// The file in "module" of @coral-xyz/anchor has this shape: `export`, and a store to `exports` behind a test.
const storesBehindATest = {
  "node_modules/stores/package.json": `{ "name": "stores", "version": "1.0.0", "main": "./cjs/index.js", "module": "./esm/index.js", "types": "./index.d.ts" }`,
  "node_modules/stores/index.d.ts": `export declare const field: string;\nexport declare class Wallet {}`,
  "node_modules/stores/cjs/index.js": `exports.field = "main";\nexports.Wallet = class Wallet {};`,
  "node_modules/stores/esm/index.js": `import { isBrowser } from "./common.js";
export { field } from "./field.js";
if (!isBrowser) {
  exports.Wallet = require("./wallet.js").default;
}`,
  "node_modules/stores/esm/common.js": `export const isBrowser = typeof window !== "undefined";`,
  "node_modules/stores/esm/field.js": `export const field = "module";`,
  "node_modules/stores/esm/wallet.js": `export default class Wallet {}`,
};

buildBothWays("compile/aot/a store to `exports` in an ES module, by where it stands and when it runs", {
  'behind a test in the "module" of a package, read from the namespace': {
    files: {
      "main.ts": `import * as stores from "stores";
console.log(typeof stores.Wallet, stores.field, "Wallet" in stores);`,
      ...storesBehindATest,
    },
    prints: "function module true\n",
  },
  "the same store, read by name": {
    files: {
      "main.ts": `import { Wallet, field } from "stores";
console.log(typeof Wallet, field);`,
      ...storesBehindATest,
    },
    prints: "function module\n",
  },
  "the same store, read from import()": {
    files: {
      "main.ts": `const stores = await import("stores");
console.log(typeof stores.Wallet, stores.field, "Wallet" in stores);`,
      ...storesBehindATest,
    },
    prints: "function module true\n",
  },
  "at the top of the file, and to `module.exports` behind a test": {
    files: {
      "main.ts": `import * as stores from "./stores.js";
import { declared, top, nested } from "./stores.js";
console.log(declared, top, nested, stores.top, stores.nested);`,
      "stores.js": `export const declared = 1;
exports.top = 2;
if (declared) {
  module.exports.nested = exports.top + declared;
}`,
    },
    prints: "1 2 3 2 3\n",
  },
  "in a function that the file calls, and in one that the importer calls later": {
    files: {
      "main.ts": `import * as stores from "./stores.js";
console.log(stores.now, stores.later);
stores.storeLater("later");
console.log(stores.later);`,
      "stores.js": `export function storeLater(value) {
  exports.later = value;
}
function storeNow() {
  exports.now = "now";
}
storeNow();`,
    },
    prints: "now undefined\nlater\n",
  },
  // The name is an export from the start, as that of `export let` without a value is.
  "where the store never runs": {
    files: {
      "main.ts": `import * as stores from "./stores.js";
console.log(stores.declared, stores.never, "never" in stores);`,
      "stores.js": `export const declared = "declared";
if (process.argv.includes("--store")) exports.never = "stored";`,
    },
    prints: "declared undefined true\n",
  },
  // What stands behind the test is no use of `exports` or of `module`, so the store at the end is still one to a name.
  "behind a test of `typeof exports` and of `typeof module`": {
    files: {
      "main.ts": `import * as stores from "./stores.js";
console.log(stores.kinds, stores.stored, (stores as Record<string, unknown>).guarded);`,
      "stores.js": `export const kinds = typeof exports + " " + typeof module;
if (typeof exports !== "undefined") exports.guarded = "taken";
if (typeof module === "object" && module.exports) module.exports = { replaced: true };
exports.stored = "stored";`,
    },
    prints: "undefined undefined stored undefined\n",
  },
  // The value comes from a call: a bundle lifts a function that is written out to the top of a file that `import()` loads.
  "in a file of a cycle, where the other file reads the name before the store": {
    files: {
      "main.ts": `import { seen } from "./stores.js";
console.log(seen);`,
      "stores.js": `import { early, late } from "./reader.js";
export const before = late();
exports.stored = late.bind(null);
export const seen = [early, before, late()].join(" ");`,
      "reader.js": `import { stored } from "./stores.js";
export const early = typeof stored;
export const late = () => typeof stored;`,
    },
    prints: "undefined undefined function\n",
  },
  "in a file that two files import": {
    files: {
      "main.ts": `import { one } from "./one.js";
import { two } from "./two.js";
console.log(one() === two(), one().from);`,
      "stores.js": `export const declared = "declared";
if (declared) exports.stored = { from: "stores" };`,
      "one.js": `import { stored } from "./stores.js";
export const one = () => stored;`,
      "two.js": `import * as stores from "./stores.js";
export const two = () => stores.stored;`,
    },
    prints: "true stores\n",
  },
  // A build without `aot` folds no `typeof module` of a TypeScript file. Nothing declares the name there, so the answer is the same.
  "in a TypeScript file, beside a store behind a test of `typeof module`": {
    files: {
      "main.ts": `import * as stores from "./stores";
import { kind, stored, store } from "./stores";
store("stored");
console.log(kind, stored, (stores as Record<string, unknown>).guarded);`,
      "stores.ts": `export const kind: string = typeof module;
if (typeof module !== "undefined" && module.exports) module.exports.guarded = "taken";
export function store(value: string): void {
  exports.stored = value;
}`,
    },
    prints: "undefined stored undefined\n",
  },
  // The three below store through the object, and the names come up while the file runs, so the module has no export for them.
  // A build without `aot` hands the file the namespace object that importers hold, and the names are on it. A build with `aot` hands
  // it an object of its own and warns with TS100107: the file reads its names back, and importers see none of them.
  "by a key that a loop makes": {
    files: {
      "main.ts": `import * as table from "./table.js";
console.log(Object.keys(table).join(), table.read("a"), table.read("b"));`,
      "table.js": `for (const key of ["a", "b"]) exports[key] = key.toUpperCase();
export const read = key => exports[key];`,
    },
    prints: "read,a,b A B\n",
    differs: { stdout: "read A B\n" },
  },
  "by a function that is handed `exports`": {
    files: {
      "main.ts": `import * as holder from "./holder.js";
console.log(Object.keys(holder).join(), holder.filled().name);`,
      "holder.js": `function fill(target) {
  target.name = "filled";
  return target;
}
const target = fill(exports);
export const filled = () => target;`,
    },
    prints: "filled,name filled\n",
    differs: { stdout: "filled filled\n" },
  },
  "by `Object.assign()` on `module.exports`": {
    files: {
      "main.ts": `import * as assigned from "./assigned.js";
console.log(Object.keys(assigned).join(), assigned.read().one, assigned.read().two);`,
      "assigned.js": `const target = Object.assign(module.exports, { one: 1, two: 2 });
export const read = () => target;`,
    },
    prints: "read,one,two 1 2\n",
    differs: { stdout: "read 1 2\n" },
  },
});

test("the build warns once for each file with `export` that uses `exports` or `module` as an object", async () => {
  using dir = tempDir("aot-exports-as-an-object", {
    "main.ts": `import "whole";\nimport "./keys.js";\nimport "./names.js";\n`,
    "node_modules/whole/package.json": `{ "name": "whole", "version": "1.0.0", "main": "./cjs.js", "module": "./assigns.js" }`,
    "node_modules/whole/cjs.js": `exports.one = 1;\n`,
    "node_modules/whole/assigns.js": `export const declared = 1;\nObject.assign(module.exports, { one: 1 });\n`,
    "keys.js": `export const declared = 1;\nfor (const key of ["a", "b"]) exports[key] = key;\nconst held = exports;\ndelete held.a;\n`,
    // A name that is spelled, a store that never runs, and uses of the object behind a test of `typeof`.
    "names.js": `export const declared = 1;
exports.top = 2;
if (process.argv.includes("--store")) module.exports.never = 3;
if (typeof module === "object" && module.exports) module.exports = { replaced: true };
if (typeof exports !== "undefined") Object.assign(exports, { guarded: 4 });
`,
  });
  const outfile = join(String(dir), isWindows ? "program.exe" : "program");
  const command = [bunExe(), "build", "--compile", "--aot", "main.ts", "--outfile", outfile];
  const { stderr, exitCode } = await run(command, String(dir));
  const warned = [...stderr.matchAll(/TS100107: (.*)\s+at .*[\\/](\w+\.js):(\d+):/g)];
  const inAPackage = (text: string) => text.includes("--main-fields main --main-fields module");
  expect(warned.map(it => [it[2], it[3], inAPackage(it[1])]).sort()).toEqual([
    ["assigns.js", "2", true],
    ["keys.js", "2", false],
  ]);
  expect(exitCode).toBe(0);
});

// `bun check --aot` lists what the build of an executable would report, so it takes these files as that build does and not as
// the modes that run a program in place do: a name that is spelled is an export for the checker, and a use of the object gets TS100107.
test("`bun check --aot` takes `exports` in a file with `export` as the build of an executable does", async () => {
  using dir = tempDir("aot-check-exports-in-an-es-module", {
    "main.ts": `import * as stores from "./stores.js";
import { f } from "./stores.js";
import "./assigns.js";
console.log(typeof f, typeof stores.g);
`,
    "stores.js": `export const a = 1;\nexports.f = () => {};\nexports.g = function () {};\n`,
    "assigns.js": `export const a = 1;\nObject.assign(exports, { b: 2 });\n`,
  });
  const command = [bunExe(), "check", "--aot", "--no-pretty", "main.ts"];
  const { stdout, stderr, exitCode } = await run(command, String(dir), { ...bunEnv, NO_COLOR: "1" });
  const output = stdout + stderr;
  const warned = [...output.matchAll(/(\w+\.js)\((\d+),\d+\): warning TS100107:/g)];
  expect({
    warned: warned.map(it => [it[1], it[2]]),
    errors: output.match(/error TS\d+/g) ?? [],
    clean: output.includes("No type errors in 3 files"),
    exitCode,
  }).toEqual({ warned: [["assigns.js", "2"]], errors: [], clean: true, exitCode: 0 });
});
