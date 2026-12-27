// In a minified executable, toString() returns for a function the code that Bun prints for it, with --aot and without.
// With --aot, that code keeps the names of its variables, which some programs read.
import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDirWithBunTypes as tempDir } from "harness";
import { join } from "node:path";
import { built, slot, spawned } from "./harness/commands";
import { describe, test } from "./supported";

const buildLimit = 300_000;

async function textsIn(files: Record<string, string>, minifies: string) {
  using dir = tempDir("aot-function-source", files);
  const [entry] = Object.keys(files);
  const run = async (name: string, ...flags: string[]) => {
    const outfile = join(String(dir), isWindows ? name + ".exe" : name);
    const command = [bunExe(), "build", "--compile", ...flags, entry, "--outfile", outfile];
    built(await spawned(command, String(dir), bunEnv));
    const { stdout, stderr, exitCode } = await spawned([outfile], String(dir), bunEnv);
    expect({ stderr, exitCode }).toEqual({ stderr: "", exitCode: 0 });
    return JSON.parse(stdout) as string[];
  };
  return { plain: await run("plain", minifies), aot: await run("aot", "--aot", minifies) };
}

const show = "console.log(JSON.stringify(shown.map(String)));\n";
const programs: Record<string, Record<string, string>> = {
  "functions and arrows": {
    "main.ts": `// @ts-nocheck
/* in front */ function declared<T>(this: unknown, a: T, b?: number, ...rest: T[]): T[] { /* inside */ return rest } // behind
async function asynchronous(list) { await list; for await (const it of list) console.log(it); }
function* generator() { yield; const sent = yield* generator(); yield (sent, 1) }
async function* asynchronousGenerator({ a, b: [c] }) { yield await a; yield () => { return undefined }; return undefined }
function parameters({ a, b: [c, d = 1] = [], ...rest }, [e, , f] = [], g = () => 1, ...h) {}
const shown: unknown[] = [
  declared, asynchronous, generator, asynchronousGenerator, parameters,
  a => a, async a => a, (a, b) => { return a + b }, ({ a }) => a, ([a, , b]) => b, (a = 1) => a, (...a) => a,
  () => ({}), () => ({ a: 1 }).a, () => undefined, () => () => 1, a => "x" in a, (a: any) => (a as any).b!.c, () => class {},
  function () { return 1 }, function named() { return named }, async function () {}, function* () {},
];
${show}`,
  },
  "methods, accessors and classes": {
    "main.ts": `// @ts-nocheck
const key = "computed";
class Base { constructor(private one: string, readonly two = 2, three?: number) { this.sum = three } }
class Derived<T> extends Base implements Iface {
  // fields
  field = 1; untouched: string; declare declared: number; static shared = () => 1; #own = 2; "quoted-name" = 3; [key] = 4;
  constructor(public added: T) { super("x"); this.last = 1 }
  get value() { return this.#own } set value(it) { this.#own = it }
  async *each() { yield 1 } *some() {} async later() {} static make() { return new this(1) } [key + 1]() {} "quoted"() {} 12() {}
  #hidden() { return #own in this } overloaded(a: string): void; overloaded(a) { return a }
  static { this.ready = true }
}
interface Iface {}
abstract class Abstract { abstract missing(): void; present() {} }
const object = { method() { return 1 }, get got() { return 1 }, set got(it) {}, async later() {}, *some() {}, [key]() {}, "quoted-name"() {}, arrow: () => 1, named: function inner() {} };
const accessor = (of: object, name: string) => Object.getOwnPropertyDescriptor(of, name)!;
const shown: unknown[] = [
  Base, Derived, Abstract, class {}, class extends Base {}, class Named { only() {} },
  Derived.prototype.each, Derived.prototype.later, Derived.make, Derived.prototype.quoted, Derived.prototype.computed1, Derived.prototype[12], Derived.prototype.overloaded, Derived.shared,
  accessor(Derived.prototype, "value").get, accessor(Derived.prototype, "value").set, accessor(object, "got").get, accessor(object, "got").set,
  object.method, object.later, object.some, object.computed, object["quoted-name"], object.arrow, object.named,
];
${show}`,
  },
  "statements": {
    "main.ts": `// @ts-nocheck
export {};
function branches(a, b) {
  // a comment
  if (a) b(); else if (b) a(); else { a(), b() }
  if (a) { if (b) return 1 } else return
  if (a) for (;;) if (b) break; else continue
  switch (a) { case 1: case "two": b(); break; case 3: { a() } default: }
  try { a() } catch { b() } finally {}
  try { a() } catch (error) { throw error }
  return ( // a comment
    a ? b : undefined
  );
}
function loops(list) {
  for (let i = 0, j = 1; i < 10; i++, j--) {} for (const it of list) it(); for (const it in list) it(); for (; list;) list();
  while (list) { list() } do list(); while (list); do { list() } while (!!list)
  outer: for (const it of list) { if (it) continue outer; break outer }
}
function declarations(o) {
  var a = 1, b; let c = o.c, d = o.other; const { e, f: g = 1, ...h } = o, [i, , j] = o
  if (o) { function inBlock() { return 1 } inBlock(); class Inner {} return Inner }
  const overLines = { a, b,
    c: [1,
      2] };
  ({ a, b } = o); o.a == null ? void 0 : o.a(); void o(); return undefined
}
const shown: unknown[] = [branches, loops, declarations];
${show}`,
  },
  "expressions": {
    "main.ts": `// @ts-nocheck
function operators(a, b, c) {
  return [a + b - c * a ** b, (a + b) * c, a - (b - c), a ?? (b || c), 1 === a, null != a, "function" == typeof a, a in b, !(a instanceof b), - -a, a - -b, a++ + ++b, (a, b), a = b, a ||= b, a ? b : c, (a = b) ? a : c, [...a, , b], delete a.b, void 0, typeof (a + b)];
}
function members(a, b) {
  return [a.b, a["b"], a["b-c"], a[0], a?.b?.[b]?.(a), (a?.b).c, new a, new a(), new a.b(1), new (a())(), new a().b, (0, a.b)(), (() => a)(), (function () {})(), a(...b), (1).toFixed(), 1.5.toFixed(), \`t\${a}\`.length, a\`b\${a}\`, { a, b: 1, "c-d": 2, 3: 4, ["e"]: 5, ...a, __proto__: null }, /a[/]/gi, import.meta.url];
}
function literals() {
  return ["it's", 'say "hi"', "tab\\t", 0x10, 1e21, 1_000, .5, 10n, \`a\${1}b\`, "é", "\\u{1F600}", "a" + "b"];
}
function keys({ "a": a, "b": c }) {
  return [{ "a": a, "b": c, get "c"() { return 1 }, async "d"() {} }, class { static "e" = 1; static "f"() {} }];
}
const shown: unknown[] = [operators, members, literals, keys];
${show}`,
  },
  "branches that never run, and enums": {
    "main.ts": `// @ts-nocheck
enum Color { Red = -1, Green = 5, "dashed-name" = 7 }
enum Tone { Low = "low" }
function enums(o) {
  return [Color.Green.toFixed(), 1 - Color.Red, { [-Color.Green]: Tone.Low }, o.Green, Color[5], Color["dashed-name"], \`\${Color.Green}\`];
}
function branches(o) {
  if (false) { o.a() }
  if (true) { o.a() } else { o.b() }
  if (false) o.c();
  if (false) { var a = 1, { b } = o }
  if (false) var d = 1;
  if (o.x) { o.y() } else if (false) { o.z() } else { o.w() }
  if (o.x) { if (false) { o.q() } else { o.r() } }
  true && o.a(); false && o.b(); true || o.c(); false ? o.f() : o.g();
  return [a, b, d, true && o.m, "" || o.n, true ? o.o : o.p];
}
const shown: unknown[] = [enums, branches];
${show}`,
  },
  "commas behind code that never runs": {
    "main.ts": `// @ts-nocheck
function commas(log, run, c, d) {
  let x = 1; false && log(), run();
  if (c) d(); false && log(), run();
  run(), false && log(), run(x);
  true || log(), run(), 0;
  for (; c; c = false) d(); x, run();
  switch (c) { case 1: d(); 0, run(), d() }
}
const shown: unknown[] = [commas];
${show}`,
  },
  "JSX": {
    "main.tsx": `/** @jsxRuntime classic */
/** @jsx create */
// @ts-nocheck
const create = (...parts) => parts;
const Part = ({ name }) => <b>{name}</b>;
function Page(props) {
  return <div id="a" {...props} hidden>text {props.text}<Part name={props.name} /><props.Other /></div>;
}
const shown: unknown[] = [Part, Page];
${show}`,
  },
  "CommonJS": {
    "main.ts": `// @ts-nocheck
import shown from "./old.cjs";
${show}`,
    "old.cjs": `"use strict";
function Old(x) { if (!(this instanceof Old)) return new Old(x); this.x = x }
Old.prototype.method = function () { var that = this; return function () { return that.x } };
module.exports = [Old, Old.prototype.method, new Old(1).method(), function (callback) { return callback && callback(null) }];
`,
  },
};

describe.concurrent("toString() returns for a function", () => {
  for (const [name, files] of Object.entries(programs)) {
    test(
      "what Bun prints for it: " + name,
      () =>
        slot(async () => {
          const { plain, aot } = await textsIn(files, "--minify-whitespace");
          expect(aot).toEqual(plain);
          expect(plain.join("")).not.toContain("native code");
        }),
      buildLimit,
    );
  }

  test(
    "code with the names of its variables, with --minify",
    () =>
      slot(async () => {
        const { aot } = await textsIn(
          {
            "main.ts": `// @ts-nocheck
function sum(numbers, { startValue = 0, ...otherOptions } = {}) {
  let runningTotal = startValue;
  for (const currentNumber of numbers) runningTotal += currentNumber;
  class Result { static made = 1; get self() { return Result } }
  const describeResult = function again(depth, runningTotal) {
    return depth ? again(depth - 1, runningTotal) : { runningTotal, otherOptions, made: new Result().self.made };
  };
  const { runningTotal: total, made = 2 } = describeResult(2, runningTotal);
  return [total, made, otherOptions, typeof Result];
}
const text = String(sum);
const evaluated = (0, eval)("(" + text + ")");
console.log(JSON.stringify([
  JSON.stringify(evaluated([1, 2], { startValue: 3, other: 4 })),
  text.slice(0, text.indexOf(")") + 1),
  String(/\\n/.test(text)),
]));
`,
          },
          "--minify",
        );
        expect(aot).toEqual([
          '[6,1,{"other":4},"function"]',
          "function sum(numbers,{startValue=0,...otherOptions}={})",
          "false",
        ]);
      }),
    buildLimit,
  );

  test(
    "code that means the same where a variable hides a constant or is named like a keyword",
    () =>
      slot(async () => {
        for (const minifies of ["--minify-whitespace", "--minify"]) {
          const { plain, aot } = await textsIn(
            {
              "main.ts": `// @ts-nocheck
function constants(undefined, NaN, Infinity) { return [void 0, 0 / 0, 1 / 0, -1 / 0, 2 * (1 / 0), (0 / 0) ** 2, typeof (void 0)?.x].map(String) }
function nested(undefined) { return () => [void 0].map(String) }
function loop(async) { for ((async) of [1, 2]); return async }
const evaluated = it => (0, eval)("(" + it + ")");
console.log(JSON.stringify([
  ...evaluated(constants)(7, 8, 9), ...evaluated(nested)(7)(), String(evaluated(loop)()),
]));
`,
            },
            minifies,
          );
          expect(plain).toEqual([
            "undefined",
            "NaN",
            "Infinity",
            "-Infinity",
            "Infinity",
            "NaN",
            "undefined",
            "undefined",
            "2",
          ]);
          expect(aot).toEqual(plain);
        }
      }),
    buildLimit * 2,
  );
});
