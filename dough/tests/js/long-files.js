// Files that are long enough to be skimmed by several threads
const fs = require("fs"), path = require("path");
const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "long-files-"));
let made = 0;

function piece(i) {
  return `
function plain${i}(a) { return a + shared + ${i}; }
var named${i} = function self(n) { return n > 0 ? self(n - 1) + 1 : typeof plain${i}; };
var late${i} =
  function outer${i}() { return typeof outer${i} + shared; };
const text${i} = \`
function inText${i}(shared) { return shared; }
\${function () { return shared; }()}\`;
/*
function inComment${i}() { \` */
class Shape${i} {
  #own = ${i};
  static of() { return new this().#own; }
  get twice() { return this.#own * 2 + shared; }
  async *each() { yield super.toString; }
}
const methods${i} = {
  first(a) { return /[/}]"/.test(a) ? shared : this === undefined; },
  if(a) { return a; },
  async second() { await 0; return arguments.length; },
};
const arrow${i} = (a, b = () => shared) => a + b();
function strict${i}() { "use strict"; return function () { return this; }(); }
if (shared) { function hidden() { return self; } var inBlock${i} = hidden; }
all.push(() => [plain${i}(1), named${i}(2), late${i}(), text${i}.length, Shape${i}.of(), new Shape${i}().twice, methods${i}.first('}"'), (0, methods${i}.first)(""), methods${i}.if(3), arrow${i}(4), strict${i}(), inBlock${i}()].join());
`;
}

function load(head, fault, at, tail = "") {
  let text = head + "\nlet shared = 1, self = 'outside', all = module.exports = [];\n";
  for (let i = 0; i < 500; i++) text += piece(i) + (i === at ? fault : "");
  const file = path.join(dir, made++ + ".cjs");
  fs.writeFileSync(file, text + tail + "\nshared = 2;");
  try {
    const all = require(file);
    return all.length + " " + [0, 123, 377, 499].map(i => all[i]()).join(" ");
  } catch (e) {
    return "refused";
  }
}

console.log(load("", "", -1));
console.log(load("(function () {", "", -1, "})();").length, load("/* 'use strict' */", "", -1));
for (const at of [10, 300, 480]) {
  for (const fault of ["function bad() { let a, a; }", "function bad() { return /(/; }", "function bad() { new.target = 1; }", "function bad() { return this.#none; }", "const bad = () => { super.x; };"])
    console.log(at, load("", fault, at));
  console.log(at, load("", "function fine() { with ({}) return 010; }", at).length);
}

// Files that are looked at before they are asked for
const write = (name, text) => (fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true }), fs.writeFileSync(path.join(dir, name), text));
const module_ = (i, more) => `let shared = ${i + 1}, self = 0, all = module.exports = [];${piece(i)}${more}\nshared++;`;
for (let i = 0; i < 40; i++) write(`many/m${i}.js`, module_(i, i < 39 ? `all.push(...require("./m${i + 1}"));` : "for (const until = Date.now() + 30; Date.now() < until; );") + ["// from", "// from ", "// import", "// require("][i & 3]);
write("many/changes.js", "let x = 1; module.exports = function () { let x = 2; return x; };");
write("many/wrong.js", "module.exports = function () { return /(/; };");
write("many/strict.mjs", "let x = 3; export default function () { return [typeof this, x].join(); }");
write("many/node_modules/some/package.json", '{ "main": "./lib/it" }');
write("many/node_modules/some/lib/it.js", module_(7, ""));
for (const [i, end] of ["from", "from ", "import", "require(", 'from "', "require('."].entries()) write(`many/ends${i}.js`, "// " + end);
write("many/index.js", `const first = require("./m0"); // require("./ends0") require("./ends1") require("./ends2") require("./ends3") require("./ends4") require("./ends5")
  module.exports = { first, rest: [() => require("./changes")(), () => require("./wrong"), () => (0, require("./strict.mjs").default)(), () => require("some")[0]()] };`);
const { first, rest } = require(path.join(dir, "many"));
for (const until = Date.now() + 30; Date.now() < until; );
write("many/changes.js", "let x = 1; module.exports = function () { let y = 2; return x; };");
console.log(first.length, first[0](), first[39]());
for (const it of rest) {
  try {
    console.log(it());
  } catch {
    console.log("refused");
  }
}

// The same with types and tags
const typed = i => `
import type { Only } from "./only";
import { type Also, kept } from "./only.js";
${i < 29 ? `import next from "./t${i + 1}${i % 3 ? "" : ".js"}";` : "const next: unknown[] = [];"}
let shared: number = ${i}, T = "value";
enum Kind { A = ${i}, B }
namespace Inner { export const it = shared; export function get(): number { return it + shared; } }
abstract class Base<T> { constructor(protected readonly own: T) {} abstract get(): T; static of?<U>(x: U): U; }
class Derived extends Base<number> implements Only { declare more: string; get(): number { return this.own + shared; } }
function generic<T extends Also = Also>(this: void, a: T, b?: number): T | string { return (a as T) ?? T; }
function over(a: string): string;
function over(a: unknown): unknown { return <T,>(x: T): T => (a as T) ?? x; }
const arrow = <T,>(a: T): [T, typeof shared] => [a, shared!];
function uses(): number { return kept satisfies number; }
shared++;
export default [() => [Kind.B, Inner.get(), new Derived(1).get(), generic(null!), (over as any)(null)(5), arrow(1), uses()].join(), ...next];`;
for (let i = 0; i < 30; i++) write(`typed/t${i}.ts`, typed(i) + (i === 29 ? `\nimport "./late";` : ""));
write("typed/late.ts", `// from "./never" from "./tags" from "./pragma" from "./other/tags" from "./wrong"`);
write("typed/never.ts", "");
write("typed/only.ts", "export interface Only {} export type Also = {} | null; export const kept = 7;");
write("typed/wrong.ts", "export function it(): number { let a: number, a: string; }");
for (const name of ["jsx-runtime", "jsx-dev-runtime"])
  write(`typed/node_modules/react/${name}.js`, "exports.jsx = exports.jsxs = exports.jsxDEV = t => 'r' + t; exports.Fragment = 'rAll';");
const tags = `const h = (t: string, p: unknown, ...c: unknown[]) => "h" + t + c, All = "All", g = { h: (t: string) => "g" + t, All: "gAll" }, own = (t: string) => "own" + t;
function scope(h: (...all: any[]) => string, g: any, own: any) { return function (): string { return <><b>{1}</b></> + <i />; }; }
export default () => [scope(h, g, own)(), scope(own, { h, All }, h)()].join();`;
write("typed/tags.tsx", tags);
write("typed/pragma.tsx", "/** @jsxRuntime classic */\n/** @jsx own */\n/** @jsxFrag All */\n" + tags);
write("typed/other/tags.tsx", "/** @jsxRuntime classic */\n/** @jsx g.h */\n/** @jsxFrag g.All */\n" + tags);
(async () => {
  const all = (await import(path.join(dir, "typed/t0.ts"))).default;
  for (const until = Date.now() + 30; Date.now() < until; );
  console.log(all.length, all[0](), all[17](), all[29]());
  for (const name of ["tags.tsx", "pragma.tsx", "other/tags.tsx", "wrong.ts"])
    console.log(await import(path.join(dir, "typed", name)).then(it => it.default(), () => "refused"));
  fs.rmSync(dir, { recursive: true });
})();
