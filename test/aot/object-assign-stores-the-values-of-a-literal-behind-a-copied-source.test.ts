import { expect } from "bun:test";
import { bunEnv, bunExe, isWindows, tempDir } from "harness";
import { join } from "node:path";
import { run } from "./harness/run";
import { test } from "./supported";

// Object.assign({}, source, { name: value }) copies the source and stores the values of the literal into the copy, and so does TypeScript's __assign once it is Object.assign.
const program = `"use strict";
var __assign = (this && this.__assign) || function () {
  __assign = Object.assign || function (t) { return t; };
  return __assign.apply(this, arguments);
};
var lib = {};
lib.__assign = __assign;
const out = [];
const show = v => JSON.stringify(v, (k, x) => x === undefined ? "undefined" : typeof x === "function" ? "fn " + x.name : typeof x === "bigint" ? "n" + x : x);
const order = [];
const note = (n, v) => (order.push(n), v);
function tell(name, f) {
  order.length = 0; let r;
  try { const v = f(); r = show(v) + " " + (v !== null && typeof v === "object" ? Reflect.ownKeys(v).map(String).join() + " " + show(Object.values(Object.getOwnPropertyDescriptors(v)).map(d => [d.writable, d.enumerable, d.configurable])) : ""); } catch (e) { r = e.name + ": " + e.message; }
  out.push(name + " " + r + " [" + order.join() + "]");
}
const J = s => JSON.parse(s);
const sym = Symbol("s");
const sources = {
  row: J('{"a":1,"b":2}'), none: J("{}"), null: null, undef: undefined, num: 5, text: "xy", arr: [1, 2], fn: Object.assign(function q() {}, { a: 3 }),
  sym: { [sym]: 1, a: 2 }, getter: { get a() { order.push("get a"); return 7; } }, thrower: { get a() { throw new RangeError("get"); } },
  frozen: Object.freeze({ a: 1, c: 2 }), proxy: new Proxy({ a: 1, z: 2 }, { ownKeys(t) { order.push("keys"); return Reflect.ownKeys(t); } }), big: Object.fromEntries(Array.from({ length: 90 }, (_, i) => ["k" + i, i])), idx: J('{"3":1,"1":2,"a":0}'),
  dict: (() => { const o = J('{"a":1,"b":2,"c":3}'); delete o.b; return o; })(), inst: new (class K { a = 1; get g() { return 1; } })(), hidden: Object.defineProperty({ a: 1 }, "h", { value: 2 }),
};
const targets = {
  obj: () => ({ a: 0 }), nul: () => null, undef: () => undefined, num: () => 4, text: () => "ab", arr: () => [9], fn: () => function r() {}, frozen: () => Object.freeze({ a: 1 }), sealed: () => Object.seal({ a: 1 }), readonly: () => Object.defineProperty({}, "b", { value: 1 }),
  setter: () => ({ set b(v) { order.push("set b " + v); } }), below: () => Object.create({ set n(v) { order.push("above n " + v); } }), proxy: () => new Proxy({}, { set(t, k, v) { order.push("trap " + String(k)); t[k] = v; return true; } }), nullproto: () => Object.create(null),
};
function forms(name, s) {
  tell(name + " copy+lit", () => Object.assign({}, s, { b: note("b", 5), n: note("n", 6) }));
  tell(name + " copy+lit+value", () => Object.assign({}, s, { b: 5 }, sources.row, { a: undefined }));
  tell(name + " copy+empty", () => Object.assign({}, s, {}));
  tell(name + " copy+method", () => Object.assign({}, s, { m() { return 1; }, f: () => 2, g: function () {} }));
  tell(name + " copy+throw", () => Object.assign({}, note("s", s), { b: note("b", 1), n: (() => { throw new Error("value"); })() }));
  tell(name + " copy+proto", () => Object.assign({}, s, { __proto__: { z: 1 }, q: 1 }));
  tell(name + " copy+computed", () => Object.assign({}, s, { ["b" + ""]: 1, c: 2 }));
  tell(name + " copy+twice", () => Object.assign({}, s, { b: 1, b: 2 }));
  tell(name + " copy+many", () => Object.assign({}, s, { a: note(1, 1), b: note(2, 2), c: note(3, 3), d: note(4, 4), e: note(5, 5), f: note(6, 6), g: note(7, 7), h: note(8, 8), i: note(9, 9), j: note(10, 10), k: note(11, 11), l: note(12, 12) }));
  tell(name + " ts", () => __assign(__assign({}, s), { b: note("b", 5), n: 6 }));
  tell(name + " ts lit first", () => __assign({ b: 1, n: 2 }, s));
  tell(name + " ts three", () => __assign(__assign(__assign({ z: 0 }, s), { b: 5 }), sources.row));
  tell(name + " ts flat", () => __assign({}, s, { b: 5 }, sources.row));
  tell(name + " lib", () => lib.__assign(lib.__assign({}, s), { b: note("b", 5) }));
  tell(name + " ts throw", () => __assign(__assign({}, s), { b: (() => { throw new Error("value"); })() }));
  tell(name + " tail", () => (function () { return Object.assign({}, s, { b: 1 }); })());
}
function onto(name, make) {
  tell(name + " ts lit", () => __assign(make(), { b: note("b", 5), n: note("n", 6) }));
  tell(name + " ts lit+value", () => __assign(make(), { b: 5 }, sources.row));
  tell(name + " ts value", () => __assign(make(), sources.row));
  tell(name + " ts same", () => { const t = make(); return __assign(t, { b: 1 }) === t; });
}
for (let round = 0; round < 3; round++) {
  for (const k in sources) forms(k, sources[k]);
  for (const k in targets) onto(k, targets[k]);
  if (round === 1) { __assign = function (t, ...r) { order.push("mine " + arguments.length); return Object.assign(t, ...r); }; lib.__assign = __assign; }
}
console.log(out.join("\\n"));
function where() { try { __assign(Object.freeze({}), { b: 1 }); } catch (e) { return e.stack.split("\\n").slice(0, 3).map(l => l.replace(/\\(.*[\\\\/]/, "(")).join("|"); } }
console.log(where());
`;

test.concurrent.each(["program.cjs", "program.mjs"])(
  "literals behind a copied source of Object.assign, in %s",
  async file => {
    using dir = tempDir("aot-object-assign-literals", { [file]: program });
    const directory = String(dir);
    const env = { ...bunEnv, NO_COLOR: "1" };
    const build = [bunExe(), "build", "--compile", "--aot", file, "--outfile", "program"];
    expect(await run(build, directory, env)).toMatchObject({ exitCode: 0 });
    const [plain, compiled] = await Promise.all([
      run([bunExe(), file], directory, env),
      run([join(directory, isWindows ? "program.exe" : "program")], directory, env),
    ]);
    expect(plain).toMatchObject({ exitCode: 0 });
    expect(compiled.stdout.split("\n")).toEqual(plain.stdout.split("\n"));
    expect(compiled).toMatchObject({ stderr: plain.stderr, exitCode: 0 });
  },
);
