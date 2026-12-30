// A JavaScript file of 4 MB or more is lowered in parts, on as many threads as the build has. `--aot-testing=LowersInParts` does the same with a
// small one. The program does what it does under `bun run`, and the executable is the same on one thread and on all of them.
import { expect } from "bun:test";
import { bunEnv, bunExe, isASAN, tempDir } from "harness";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { built, slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const env = { ...bunEnv, NO_COLOR: "1" };

/** Where the bytes of two files first differ, if they do. An executable is as large as Bun, so each is read a piece at a time. */
function firstDifference(one: string, other: string) {
  const files = [openSync(one, "r"), openSync(other, "r")];
  const [piece, pieceOfOther] = files.map(() => Buffer.allocUnsafe(1 << 20));
  try {
    for (let at = 0; ;) {
      const length = readSync(files[0], piece, 0, piece.length, at);
      const lengthOfOther = readSync(files[1], pieceOfOther, 0, pieceOfOther.length, at);
      const shared = Math.min(length, lengthOfOther);
      if (piece.compare(pieceOfOther, 0, shared, 0, shared) !== 0)
        return at + piece.findIndex((byte, index) => byte !== pieceOfOther[index]);
      if (length !== lengthOfOther) return at + shared;
      if (length === 0) return undefined;
      at += length;
    }
  } finally {
    files.forEach(file => closeSync(file));
  }
}

const wrapped = `var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};
var require_shapes = __commonJS({
  "shapes.js"(exports, module) {
    class Shape {
      #id; static made = 0; name = "shape";
      constructor(id) { this.#id = id; Shape.made++; }
      static is(value) { return #id in value; }
      get id() { return this.#id; }
      describe() { return this.name + " " + this.#id + " of " + this.area(); }
      area() { return 0; }
    }
    exports.Shape = Shape;
  }
});
var require_square = __commonJS({
  "square.js"(exports, module) {
    var { Shape } = require_shapes();
    exports.Square = class extends Shape {
      name = "square";
      constructor(id, side) { super(id); this.side = side; }
      area() { return this.side ** 2; }
    };
    module.exports.unit = () => new exports.Square("unit", 1);
  }
});
var require_numbers = __commonJS({
  "numbers.js"(exports, module) {
    var counter = 0;
    function next(step = 1) { return counter += step; }
    function* upTo(end) { for (let i = 0; i < end; i++) yield next(i); }
    module.exports = { next, upTo, get counter() { return counter; } };
  }
});
var { Shape } = require_shapes(), { Square, unit } = require_square(), numbers = require_numbers();
console.log(unit().describe(), new Square("big", 12).describe(), Shape.made, Shape.is(unit()), Shape.is({}));
console.log([...numbers.upTo(6)], numbers.next(), numbers.counter);
`;
const wrappedPrints = `square unit of 1 square big of 144 2 true false
[ 0, 1, 3, 6, 10, 15 ] 16 16
`;

const flat = `let shared = [], total = 0;
const limits = { low: 2, high: 9 };
function isEven(n) { return n === 0 ? true : isOdd(n - 1); }
function isOdd(n) { return n === 0 ? false : isEven(n - 1); }
function note(text) { shared.push(text); total += text.length; return shared.length; }
function Point(x, y) { this.x = x; this.y = y; }
Point.prototype.plus = function (other) { return new Point(this.x + other.x, this.y + other.y); };
Point.prototype.toString = function () { return "(" + this.x + ", " + this.y + ")"; };
class Base {
  static registry = new Map();
  static { Base.registry.set("base", this); }
  kind = "base"; list = [];
  constructor(...values) { for (const value of values) this.add(value); }
  add(value) { this.list.push(value); note(this.kind); return this; }
  get size() { return this.list.length; }
  set only(value) { this.list = [value]; }
  ["com" + "puted"]() { return this.size * limits.low; }
  async later(fail) { if (fail) throw new RangeError(this.kind); return this.list; }
}
class Derived extends Base {
  #secret = 41;
  kind = "derived"; handler = () => this.#secret + this.size;
  static create(...values) { return new this(...values); }
  add(value) { return super.add(value * 2); }
  reveal() { return this.handler() + (#secret in this ? 1 : 0); }
}
var Color = (Color => { Color[Color["Red"] = 0] = "Red"; Color[Color["Green"] = 5] = "Green"; return Color; })(Color || {});
const within = value => value >= limits.low && value <= limits.high;
const pick = ({ a, b: [c, ...rest] = [7] }, fallback = () => c) => [a, c, rest.length, fallback()];
function count(list, test) { let found = 0; for (const item of list) if (test(item)) found++; return found; }
function fails(nothing) { return nothing.property.deeper; }
async function main() {
  console.log(isEven(10), isOdd(7), isEven(3), count([1, 2, 3, 9, 10], within));
  console.log(String(new Point(1, 2).plus(new Point(3, 4))), Color.Green, Color[0]);
  const derived = Derived.create(1, 2, 3); derived.only = 8;
  console.log(derived.size, derived.computed(), derived.reveal(), derived.kind, Base.registry.size, Derived.name, derived.add.name);
  console.log(await derived.later(false), await derived.later(true).catch(error => error.name + ": " + error.message));
  console.log(pick({ a: 1, b: [2, 3, 4] }), pick({ a: 0 }), shared, total);
  try { fails(shared.missing); } catch (error) { console.log(error instanceof TypeError, error.message); }
  console.log(main.length, count.length, Base.prototype.add.length, note.name);
}
main();
`;
// `main` waits for a promise behind its third line. What stands behind the call of `main` runs before the fourth.
const flatPrintsAtOnce = `true true false 3
(4, 6) 5 Red
1 2 43 derived 1 Derived add
`;
const flatPrintsLater = `[ 8 ] RangeError: derived
[ 1, 2, 2, 2 ] [ 0, 7, 0, 7 ] [ "base", "base", "base" ] 12
true undefined is not an object (evaluating 'nothing.property')
0 2 1 note
`;

const hoisted = `var __esm = (fn, res) => function __init() { return fn && (res = fn(fn = 0)), res; };
function parse(text) { return text.split(separator).map(Number); }
var separator, defaults;
var init_options = __esm(() => { separator = ","; defaults = Object.freeze({ digits: 2, parse }); });
function format(value, { digits } = defaults) { return value.toFixed(digits) + unit; }
var unit, Formatter;
var init_format = __esm(() => {
  init_options();
  unit = " m";
  Formatter = class Formatter { constructor(digits) { this.digits = digits; } format(value) { return format(value, this); } };
});
init_format();
console.log(parse("1,2,3").map(value => format(value)), new Formatter(1).format(4.25), defaults.parse === parse);
`;
const hoistedPrints = `[ "1.00 m", "2.00 m", "3.00 m" ] 4.3 m true
`;

const named = `const arrow = () => 1;
var fn = function () { return 2; };
let cls = class { m() {} };
const obj = { a: () => 3, b: function () {}, "c d": () => 4, ["k" + 2]: () => 5, get g() { return 6; }, meth() { return 7; } };
const { d = () => 8 } = {}; let e; e = function () {}; e ||= () => 9; let h; h ??= () => 10;
class K {
  static s = () => 12; f = () => 13; static #p = function () {}; static q() { return K.#p.name; } [Symbol.iterator]() {}
  static { K.late = () => 14; }
}
function outer(x = () => 15) { return x.name; }
function traced() {
  const inner = () => { throw new Error("x"); };
  try { inner(); } catch (error) { return [/inner/.test(error.stack), /traced/.test(error.stack)]; }
}
const getter = Object.getOwnPropertyDescriptor(obj, "g").get;
console.log(arrow.name, fn.name, cls.name, new cls().m.name, obj.a.name, obj.b.name, obj["c d"].name, obj.k2.name, getter.name, obj.meth.name);
console.log(d.name, e.name, h.name, K.s.name, new K().f.name, K.q(), K.prototype[Symbol.iterator].name, K.late.name === "", outer(), traced());
console.log([1].map(function own() { return own.name; })[0], (function () {}).name === "", (class {}).name === "", (() => {}).name === "");
`;
const namedPrints = `arrow fn cls m a b c d k2 get g meth
d e h s f #p [Symbol.iterator] true x [ true, true ]
own true true true
`;

// The class is created outside of the parts, and its methods are lowered in them. Each inferred its own type for `key`, and so its own place for `#q`.
const keyed = `const sign = Symbol();
let list = [];
for (const at of "a") list.push(sign);
if (process.argv.length > 99) for (const at of "b") list = list.filter(Boolean);
 list.map(key => { class Keyed { [key] = 1; #p = "p"; #q = "q";
  a() { return "aaaaaaaaaaaaaaaaaaaa"; }
  b() { return "bbbbbbbbbbbbbbbbbbbb"; }
  c() { return "cccccccccccccccccccc"; }
  d() { return "dddddddddddddddddddd"; }
  e() { return "eeeeeeeeeeeeeeeeeeee"; }
  q() { return this.#q; } }
console.log(new Keyed().q()); });
`;

// The builds run at once, each in a slot of its own, so that their threads disturb each other. With a sanitizer one thread
// does most of the work of a build, and this test takes the longest of the file: it stands first.
test.concurrent("a file in which a part gave up is the same in every build", async () => {
  using dir = tempDir("aot-in-parts-gave-up", writeChains());
  const folder = String(dir);
  // The threads of each build. Without a sanitizer the order of the threads decides whether a part gives up: the last build
  // has one thread, so no order changes it, and the others are held to it. With a sanitizer a part gives up in every build.
  const threads = isASAN ? [8, 8, 8, 8, 8, 8] : [8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 8, 1];
  const written = threads.map((_, build) => join(folder, `program${build}`));
  const builds = await Promise.all(
    threads.map((count, build) =>
      slot(() =>
        spawned(
          [
            bunExe(),
            "build",
            "--compile",
            "--aot",
            `--aot-threads=${count}`,
            "--aot-testing=LowersInParts",
            "--aot-testing=NoExecutable",
            `--aot-out=${written[build]}`,
            "./entry.js",
            "--outfile",
            join(folder, "program"),
          ],
          folder,
          env,
        ),
      ),
    ),
  );
  for (const build of builds) built(build);
  const last = written.at(-1)!;
  // Empty programs would be the same too.
  expect(statSync(last).size).toBeGreaterThan(0);
  expect(written.map(program => firstDifference(last, program))).toEqual(written.map(() => undefined));
});

describe.concurrent("--aot-testing=LowersInParts", () => {
  test.each([
    ["modules in wrappers", wrapped, wrappedPrints],
    ["functions and classes of one scope", flat, flatPrintsAtOnce + flatPrintsLater],
    ["hoisted functions beside initializers", hoisted, hoistedPrints],
    ["names that the code around a function gives it", named, namedPrints],
    ["a class with a computed field whose key comes from a list that loops fill", keyed, "q\n"],
    ["modules in wrappers, all in one function", `\n(function () {${wrapped}}).call(this);\n`, wrappedPrints],
    ["functions and classes of one function", `;(() => {${flat}})();\n`, flatPrintsAtOnce + flatPrintsLater],
    [
      "names given inside one function",
      `;(() => {${flat}${named}})();\n`,
      flatPrintsAtOnce + namedPrints + flatPrintsLater,
    ],
    [
      "functions that wrappers around wrappers hold",
      `;(() => { var outer = 1; (  function inner() {${hoisted}} )(); })();\n`,
      hoistedPrints,
    ],
  ])("%s", (_, text, printed) =>
    slot(async () => {
      using dir = tempDir("aot-in-parts", { "bundle.js": text });
      const folder = String(dir);
      const build = (outfile: string, ...words: string[]) =>
        spawned(
          [
            bunExe(),
            "build",
            "--compile",
            "--aot",
            "--aot-testing=LowersInParts",
            ...words,
            "--outfile",
            outfile,
            "bundle.js",
          ],
          folder,
          { ...env, BUN_JSC_logAOTPhaseTimes: "1" },
        );
      const [plain, first, second] = await Promise.all([
        spawned([bunExe(), "bundle.js"], folder, env),
        build("one/program", "--aot-threads=1"),
        build("all/program"),
      ]);
      const expected = { stdout: printed, stderr: "", exitCode: 0, signal: null };
      expect(plain).toEqual(expected);
      built(first);
      built(second);
      expect(first.stderr).toContain("AOT file in parts: Lower |");
      const [one, all] = ["one/program", "all/program"].map(program => join(folder, program));
      // Nothing of the program is left to the interpreter.
      expect(await spawned([one], folder, { ...env, BUN_JSC_crashIfInterpreterIsUsed: "1" })).toEqual(expected);
      expect(firstDifference(one, all)).toBeUndefined();
    }),
  );
});

test.skipIf(!!unsupported)("a file that imports what isn't there is not lowered in parts", () =>
  slot(async () => {
    using dir = tempDir("aot-in-parts-missing", {
      "bundle.mjs": `import missing from "a-package-that-is-not-there";
export function find(list, test) {
  for (let n = 0; n < list.length; n++) {
    const item = test(list[n], n);
    if (item) return () => item + n;
  }
}
export function count(list) { let total = 0; for (const item of list) total += find([item], x => x)(); return () => total; }
export function name(a) { const b = a + missing; return () => b; }
`,
      "required.js": `try { require("./bundle.mjs"); } catch { console.log("thrown"); }`,
      "imported.js": `try { console.log(await import("./bundle.mjs")); } catch { console.log("thrown"); }`,
      "worker.js": `const worker = new Worker("./bundle.mjs"); worker.onerror = () => { console.log("thrown"); process.exit(0); };`,
    });
    const folder = String(dir);
    for (const main of ["required", "imported", "worker"]) {
      const built = await spawned(
        [bunExe(), "build", "--compile", "--aot", "--aot-testing=LowersInParts", "--outfile", main, `./${main}.js`],
        folder,
        env,
      );
      expect(built.exitCode, built.stderr).toBe(0);
      const ran = await spawned([join(folder, main)], folder, env);
      expect({ stdout: ran.stdout, exitCode: ran.exitCode }).toEqual({ stdout: "thrown\n", exitCode: 0 });
    }
  }),
);

// Two chains of functions, each of which calls the next one, through twelve files. The checker reaches a limit in some part of them, and which part that is depends on the order of the threads.
function writeChains() {
  const fileCount = 12;
  const chains = [
    {
      name: "alias",
      length: 4137,
      fileOf: (index: number) => (index * 2) % fileCount,
      body: (call: string) => `const v = ${call}; return v;`,
    },
    {
      name: "copy",
      length: 3486,
      fileOf: (index: number) => (Math.floor(index / 40) * 4 + 1) % fileCount,
      body: (call: string) => `const v = ${call}; return { n: v.n, k: v.k, l: v.l };`,
    },
  ];
  const texts = Array.from({ length: fileCount }, () => [] as string[]);
  const imported = Array.from({ length: fileCount }, () => new Map<string, number>());
  const readers = Array.from({ length: fileCount }, () => [] as string[]);
  for (const { name, length, fileOf, body } of chains) {
    const callFrom = (file: number, index: number) => {
      if (fileOf(index) !== file) imported[file].set(`${name}${index}`, fileOf(index));
      return `${name}${index}(a)`;
    };
    for (let index = 0; index <= length; index++) {
      const file = fileOf(index);
      const result = index === length ? `return { n: 1, k: "a", l: ["x", "y"] };` : body(callFrom(file, index + 1));
      texts[file].push(`export function ${name}${index}(a) { ${result} }`);
    }
    for (let reader = 0; reader < 24; reader++) {
      const file = reader % fileCount;
      const start = [0, length, (reader * 37) % (length + 1), (reader * 11) % Math.floor(length / 10)][reader % 4];
      const call = callFrom(file, start);
      const use = [
        `const v = ${call}; t += v.n;`,
        `for (const x of ${call}.l) t += x.length;`,
        `const { n, k } = ${call}; t += n + k.length;`,
      ][reader % 3];
      readers[file].push(`${name}Reader${reader}`);
      texts[file].push(`export function ${name}Reader${reader}(a) { let t = 0; ${use} return t; }`);
    }
  }
  const files: Record<string, string> = {};
  texts.forEach((functions, file) => {
    const imports = [...imported[file]].map(([name, from]) => `import { ${name} } from "./m${from}.js";`);
    files[`m${file}.js`] = [...imports, ...functions, ""].join("\n");
  });
  files["entry.js"] = [
    ...readers.map((names, file) => `import { ${names.join(", ")} } from "./m${file}.js";`),
    "let t = 0;",
    ...readers.flat().map(name => `try { t += ${name}(1); } catch {}`),
    "console.log(t);",
  ].join("\n");
  return files;
}
