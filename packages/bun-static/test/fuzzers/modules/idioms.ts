// The expressions that the build recognizes and rewrites, in every place where an expression can be.

import { parse } from "acorn";
import type { Files, Random, Subject } from "./common";
import { until } from "./scopes";

const lines = (text: string) => text.trim().split(/\s*(?:\n| ¦ )\s*/);
/** Their types are the same in an executable. */
const OF_BOTH = lines(`
  require("./data.json") ¦ require("./lib/a.cjs") ¦ require("./lib/a.cjs").f() ¦ require("./lib/" + name + ".cjs").v ¦ require("path").sep
  require(name ? "./lib/a.cjs" : "./lib/b.cjs").v ¦ require.resolve("./lib/a.cjs") ¦ typeof require ¦ require("./package.json").version
  import("./lib/c.mjs") ¦ import("./lib/" + name + ".cjs") ¦ import("os") ¦ process.env.OTHER_ENV ¦ process.argv[1] ¦ path.sep ¦ path.join("a", name)
  __dirname ¦ __filename ¦ path.join(__dirname, "data.json") ¦ fs.readFileSync(path.join(__dirname, "data.json"), "utf8").length
  __dirname + "/data.json" ¦ fs.existsSync(path.resolve(__dirname, "lib", "a.cjs")) ¦ eval("name") ¦ eval("1 + " + name.length)`);
const OF_SCRIPTS = lines(`
  module.exports ¦ exports ¦ module ¦ require.main === module ¦ module.id ¦ module.require("./lib/a.cjs").v ¦ typeof module ¦ exports.v ¦ !module.parent
  require(path.join(__dirname, "lib", name + ".cjs")).v ¦ fs.readdirSync(__dirname + "/lib").length ¦ module.filename`);
const OF_MODULES = lines(`
  import.meta.url ¦ import.meta.dirname ¦ import.meta.main ¦ import.meta ¦ import.meta.env ¦ import.meta.require("./lib/a.cjs").v ¦ import.meta.resolve("./lib/c.mjs")
  new URL("./data.json", import.meta.url) ¦ createRequire(import.meta.url)("./lib/a.cjs").v ¦ path.dirname(fileURLToPath(import.meta.url))
  fs.readFileSync(new URL("./package.json", import.meta.url), "utf8").length ¦ other.v ¦ other.f() ¦ imported ¦ fromScript`);
/** These are only compiled. */
const UNUSED = lines(`
  require ¦ require() ¦ require(...name) ¦ require(name) ¦ require.resolve() ¦ require.resolve ¦ require.resolve(name, {}) ¦ require.cache ¦ require.main ¦ require?.("./lib/a.cjs")
  new require("./lib/a.cjs") ¦ require(1) ¦ require(/a/) ¦ require(null) ¦ require("") ¦ require("./missing") ¦ require("./lib/") ¦ require(name + "/package.json") ¦ (0, require)(name)
  import(name) ¦ import(1) ¦ import(name, name) ¦ import("./data.json", { with: { type: "json" } }) ¦ import("./lib/c.mjs", { ...name }) ¦ import("./missing") ¦ import((0, name))
  new Worker ¦ new Worker(...name) ¦ new Worker(name, { ...name }) ¦ new URL ¦ new URL(...name) ¦ createRequire() ¦ createRequire(...name) ¦ createRequire(name).resolve
  eval ¦ eval() ¦ eval(...name) ¦ eval("require") ¦ eval("require")(name) ¦ eval("(") ¦ eval("") ¦ eval("1 //") ¦ new eval(name) ¦ Function("return this")() ¦ new Function("s", "return import(s)")
  path.join() ¦ path.join(__dirname) ¦ path.join(__dirname, ...name) ¦ path.join(__dirname, 1, null) ¦ path.dirname() ¦ fileURLToPath() ¦ fs.readFileSync() ¦ fs.readdirSync(__dirname) ¦ fs.readdirSync()
  [, __dirname].join("/") ¦ [, "./lib/a.cjs"].map(require) ¦ Bun.file(__dirname + "/data.json") ¦ process.mainModule ¦ process.getBuiltinModule() ¦ new Error().stack ¦ path ¦ fs`);
const CALLS = lines(
  `require(@) ¦ import(@) ¦ require.resolve(@) ¦ path.join(@, "lib") ¦ path.dirname(@) ¦ fs.readFileSync(@) ¦ new URL("./lib/", @) ¦ createRequire(@) ¦ eval(@) ¦ fileURLToPath(@) ¦ require("./lib/" + @)`,
);
const PLACES = [
  ...lines(`
    @ ¦ (0, @) ¦ [@][0] ¦ ({ k: @ }).k ¦ Object.values({ @ })[0] ¦ typeof @ ¦ !@ ¦ (@)?.nothing ¦ (name && @) ¦ (@ || 1) ¦ (name ? @ : 0) ¦ (() => @)() ¦ ((a = @) => a)()
    (({ a = @ }) => a)({}) ¦ new (class { p = @; })().p ¦ (class { static p = @; }).p ¦ (function* () { yield @; })().next().value ¦ (held = @) ¦ (@) == null
    (() => { const a = @, b = a; return b; })() ¦ (() => { try { return @; } finally {} })() ¦ (() => { for (const a of [@]) return a; })() ¦ (() => { @; })() ¦ same(@) ¦ same(...[@])
    (() => { const { nothing } = @; return nothing; })() ¦ ({ get g() { return @; } }).g ¦ (() => { if (name) @; else return 1; })()`),
  "((s, a) => a)`$" + "{@}`",
  "(\n/* é */ @ // a\n)",
];
const ODD_PLACES = [
  ...lines(`
    new @ ¦ new (@)() ¦ new (@).K() ¦ @() ¦ @?.() ¦ @?.[name] ¦ (@ = 1) ¦ (@ ||= 1) ¦ @++ ¦ delete @ ¦ ([@] = name) ¦ ({ @ } = name) ¦ ({ @ = 1 } = name) ¦ ({ ...@ }) ¦ ({ ...@ } = name) ¦ (@.p = 1) ¦ ({ [@]: 1 })
    (class extends @ {}) ¦ (@) ** 2 ¦ (() => { for (@ in name); }) ¦ (() => { for (var a = (@); ; ); }) ¦ (async () => await @) ¦ (() => { const { a, ...b } = @; }) ¦ (() => { let [, a] = @; require(a); })
    ((require, __dirname, module, path, URL) => @) ¦ (() => { var a = b + (@), b = a; require(b); }) ¦ (function f() { return require(f(@)); }) ¦ @.length ¦ @.call(name, name)`),
  "@`a`",
  "`$" + "{@}/lib/$" + "{name}`",
];
const EXPORTS = lines(`
  export default class { m() { return @; } } ¦ export default function () { return @; } ¦ export default async function* () { yield @; } ¦ export default () => @;
  export default class K extends Object { #p = @; } ¦ export const e1 = () => @, { e2 } = {}; ¦ export function e3() { return @; } ¦ export class E4 { p = @; } ¦ export { same as require, name as __dirname };
  export * from "./lib/c.mjs"; ¦ export * as e5 from "path"; ¦ export { sep, join as "a b" } from "path"; ¦ export * from "os"; ¦ export { v as default } from "./lib/c.mjs"; ¦ export { path, fs };`);

export function idioms(r: Random): Subject {
  const has = r.features({ script: 0.5, package: 0.4, entry: 0.4, typed: 0.2, eval: 0.2, unused: 0.6, early: 0.5 });
  const some = (list: string[]) =>
    r.times(1, 8, () =>
      until(
        () => r.pick(list),
        text => has.eval || !/eval|Function/.test(text),
      ),
    );
  const used = some([...OF_BOTH, ...(has.script ? OF_SCRIPTS : OF_MODULES)]);
  const unused = [...used, ...some(UNUSED)];
  const put = (places: string[], text: string) =>
    r.times(1, 2, () => r.pick(places)).reduce((inner, place) => place.replace("@", () => inner), text);
  function isValid(text: string) {
    try {
      new Bun.Transpiler({ loader: "js", logLevel: "error" }).transformSync(text);
      return !!parse(text, { ecmaVersion: "latest", sourceType: has.script ? "script" : "module" });
    } catch {
      return false;
    }
  }
  let text = has.script
    ? `${r.pick(["", '"use strict"; '])}const fs = require("fs"), path = require("path"); exports.v = 1; // kept\n`
    : `import ${r.pick(["", "* as "])}fs from "fs"; import ${r.pick(["", "* as "])}path from "path"; // kept\n`;
  text += `var held, name = ${has.early ? '"a"' : 'process.argv[9] ?? "a"'}, same = a => a, all = []; // kept\n`;
  for (let n = 4 + r.below(25); n--;) {
    const line = r.choose(
      [4, () => `all.push(() => ${put(PLACES, r.pick(used))});`],
      [1, () => `const v${n} = ${r.pick(used)}; all.push(() => ${put(PLACES, `v${n}`)});`],
      [
        has.unused && 5,
        () => `if (process.argv[9]) held = ${put([...ODD_PLACES, ...some(CALLS), "@"], r.pick(unused))};`,
      ],
      [!has.script && 1, () => r.pick(EXPORTS).replace("@", () => r.pick(used))],
    );
    if (
      isValid(text + line) &&
      !/\b(path|fs|imported|fromScript|other(\.v)?|path\.\w+|(fs|other)\.p)(\+\+| \|*= |\] =| \} =| in )/.test(line)
    )
      text += line + "\n";
  }
  const IMPORTS = {
    createRequire: '{ createRequire } from "module"',
    fileURLToPath: '{ fileURLToPath } from "url"',
    other: '* as other from "./lib/c.mjs"',
    imported: '{ v as imported } from "./lib/c.mjs"',
    fromScript: 'fromScript from "./lib/b.cjs"',
  };
  for (const [name, clause] of has.script ? [] : Object.entries(IMPORTS))
    if (text.includes(name)) text += `import ${clause};\n`;
  text += `for (const f of all) try { const v = f(); console.log(typeof v === "number" || typeof v === "boolean" ? v : typeof v); } catch (e) { console.log("!" + e.name); } // kept\n`;
  const [place, file] = [
    has.package ? "node_modules/pkg/" : "",
    `main.${r.pick(["", has.script ? "c" : "m"])}${has.typed ? "ts" : "js"}`,
  ];
  const from = `"${has.package ? "pkg" : "."}/${file}"`;
  const files: Files =
    has.entry && !has.package
      ? {}
      : r.chance(0.5)
        ? { "entry.mjs": `import ${from}; // kept\n` }
        : { "entry.cjs": `require(${from}); // kept\n` };
  const inside = {
    [file]: "// @ts-nocheck // kept\n" + text,
    "lib/a.cjs": "exports.v = 5; exports.f = function () { return this.v; }; // kept\n",
    "lib/b.cjs": "exports.v = 6; // kept\n",
    "lib/c.mjs": "export let v = 7; export function f() { return ++v; } // kept\n",
    "data.json": "[]",
    "package.json": '{"version":"1"}',
  };
  for (const [name, text] of Object.entries(inside)) files[place + name] = text;
  return {
    cases: [files],
    isValid: smaller => Object.keys(files).every(name => !name.endsWith("json") || smaller[name] === files[name]),
  };
}
