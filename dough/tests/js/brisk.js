// What general copies expect from the text of a function alone, and what they get instead.
const out = [];
const say = (...a) => out.push(a.map(v => (Object.is(v, -0) ? "-0" : typeof v === "bigint" ? v + "n" : String(v))).join(" "));
const attempt = f => { try { return f(); } catch (e) { return e.constructor.name; } };
const odd = [0, -0, 1, -1, 2.5, NaN, Infinity, 2 ** 31 - 1, -(2 ** 31), 2 ** 31, 2 ** 53, "3", "x", "", null, undefined, true, 5n, {}, [], [4],
  { valueOf() { return 7; } }, { valueOf() { return "8"; } }, { valueOf() { return 9n; } }, { valueOf() { throw new RangeError(); } }, Symbol.iterator];

function scaled(a, b) { return (a + b) * 2; }
function product(a, b) { const p = a * b; return p / 2; }
function quotient(a, b) { return a / b + a; }
function lessened(a, b) { return (a - b) * (a - 1); }
function smooth(x, n, c) { const inv = 1 / c; let last = x[0]; for (let i = 1; i <= n; i++) last = x[i] = (x[i] + c * (last + x[i])) * inv; return last; }
function upFrom(from, times) { let i = from; const seen = []; for (let k = 0; k < times; k++) { seen[k] = i; i++; } return seen.join() + ":" + String(i); }
function downFrom(from, times) { let i = from; let t = 0; for (let k = times; k > 0; k--) { t ^= i; i--; } return t + ":" + String(i); }
function indexed(list, from, to) { let t = ""; for (let i = from; i < to; i++) t += String(list[i]); return t; }
function bySteps(from) { let i = from; let n = 0; while (n++ < 3) i += 1000000000; return i; }
function nearTheEnd() { let i = 2147483645; let t = 0; for (let k = 0; k < 6; k++) { t += i; i++; } return t + ":" + i; }
function changesKind(n, other) { let s = 0.5; for (let i = 0; i < n; i++) { s = s * 1.5; if (i === 2) s = other; } return s; }
function caughtIn(list) { let s = 0.5; let i = 0; for (; i < list.length; i++) { try { s = s * list[i]; } catch { s = i / 2; } } return String(s) + i; }
function bits(a, b) { return [a | b, a & b, a ^ b, a << b, a >> b, ~a].join(); }
function compared(a, b) { return [a < b, a <= b, a > b, a >= b, a == b, a != b, a === b, a !== b, a == null, a === undefined, !a].map(Number).join(""); }
for (const a of odd) {
  for (const b of odd) for (const f of [scaled, product, quotient, lessened, bits, compared]) say(f.name, attempt(() => f(a, b)));
  say(attempt(() => smooth([1, 2, a, 4], 3, 2)), attempt(() => smooth([a, 2, 3], 2, 3)), attempt(() => smooth([1, 2, 3], 2, a)), attempt(() => smooth([1, 2, 3], a === Infinity || a > 9 ? 3 : a, 2)));
  say(attempt(() => upFrom(a, 3)), attempt(() => downFrom(a, 3)), attempt(() => bySteps(a)), attempt(() => changesKind(5, a)), attempt(() => caughtIn([2, a, 3])));
  say(attempt(() => indexed("abcdef", a === -(2 ** 31) ? 0 : a, 4)), attempt(() => indexed([1, , 3, 4], a === -(2 ** 31) ? 0 : a, 4)), attempt(() => indexed(a, 0, 2)));
}
say(nearTheEnd());

function picked(x) {
  switch (x) {
    case "a": return 1;
    case "": return 2;
    case "bb": case "cc": x = 3; break;
    default: return "none";
    case "h\u00e9": return 4;
    case "\u4e16": return 5;
    case "0": return 6;
    case "a": return 7;
    case "a long one, longer than the others": return 8;
    case "line\nbreak": return 9;
    case 1: return 10;
    case "z": return 11;
  }
  return x;
}
function kindOf(v) {
  let s = "";
  if (typeof v === "string") s += "s"; if (typeof v === "number") s += "n"; if (typeof v !== "boolean") s += "B"; if (typeof v === "symbol") s += "y";
  if (typeof v === "function") s += "f"; if (typeof v !== "object") s += "O"; if (typeof v === "undefined") s += "u"; if (typeof v === "bigint") s += "i"; if (typeof v === "null") s += "?";
  return s;
}
const halves = s => s.slice(0, s.length >> 1) + s.slice(s.length >> 1);
for (const t of ["a", "", "bb", "cc", "dd", "h\u00e9", "\u4e16", "0", "a long one, longer than the others", "a long one, longer than the other", "line\nbreak", "line", "z", "x".repeat(99)]) {
  say(picked(t), picked(halves(t)), picked(("\u4e16" + t).slice(1)), picked(new String(t)));
}
for (const a of [...odd, picked, class {}, new Proxy(picked, {}), new Proxy({}, {})]) say(picked(a), kindOf(a));
say(picked("a"), picked("cc"), picked("q"), picked(0), picked(1));

function rounded(m, x) { return [m.floor(x), m.ceil(x), m.round(x), m.trunc(x), m.abs(x), m.sqrt(x) * 2, m.max(x, 1), m.min(x, 1), m.imul(x, 3), m.pow(x, 2), m.sin(x) * 0].join(); }
function unit(s, i) { return s.charCodeAt(i) + ":" + s.charAt(i); }
function stacked(a, v) { const n = a.push(v); const m = a.push(v, v); return n + ":" + m + ":" + String(a.pop()) + ":" + a.length; }
function through(f, self, x) { return f.call(self, x, 2); }
function bare(f) { return f.call(); }
const fake = new Proxy({}, { get: (_, name) => x => name.length });
const text = new Proxy({}, { get: (_, name) => x => name });
for (const a of odd) {
  say(attempt(() => rounded(Math, a)), attempt(() => unit("héllo世", a)), attempt(() => unit(a, 0)), attempt(() => stacked([1], a)), attempt(() => stacked(a, 1)));
  say(attempt(() => through(function (x, y) { "use strict"; return typeof this + typeof x + y; }, a, a)), attempt(() => through(a, 1, 1)), attempt(() => through(Math.max, a, a)));
}
say(rounded(fake, 1), rounded(text, 1), unit(fake, 1), stacked(fake, 1), through(fake, 1, 1), bare(function () { return arguments.length; }));
say(attempt(() => stacked(Object.freeze([1]), 1)), stacked(Object.setPrototypeOf({ length: 2 }, Array.prototype), 1), stacked(Object.assign([], { length: 5 }), 1));
say(through(((a, b, c) => [a, b, c].join()).bind(null, 0), 1, 1), through(new Proxy(function () {}, { apply: (t, s, a) => a.join() }), 1, 1), attempt(() => through(class {}, 1, 1)));
const floor = Math.floor;
Math.floor = x => "no";
say(rounded(Math, 1.5));
Math.floor = Math.ceil;
say(rounded(Math, 1.5));
Math.floor = floor;

function read(o) { return o.p; }
function write(o, v) { o.p = v; }
function writeStrictly(o, v) { "use strict"; o.p = v; }
function ask(o) { return o.m(); }
const shapes = [];
for (let i = 0; i < 40; i++) {
  const proto = i % 3 === 0 ? { m() { return "m" + i; } } : i % 3 === 1 ? { p: "inherited" + i, m() { return this.p; } } : { get p() { return "got" + i; }, set p(v) { this.q = v; }, m: () => i };
  shapes.push(() => Object.assign(Object.create(proto), { ["k" + i]: i }));
}
for (let round = 0; round < 60; round++) {
  const some = round < 20 ? shapes.slice(0, 1 + (round >> 2)) : round < 40 ? shapes : shapes.slice(round - 40, round - 38);
  let line = "";
  for (const make of some) {
    const o = make();
    line += String(read(o)) + ask(o);
    write(o, round);
    line += String(read(o)) + o.q + ask(o);
    if (round % 7 === 3) Object.getPrototypeOf(o).m = () => "changed" + round;
    if (round % 11 === 5) Object.defineProperty(Object.getPrototypeOf(o), "p", { value: "fixed", writable: round % 2 === 0, configurable: true });
    if (round % 13 === 6) delete Object.getPrototypeOf(o).p;
    if (round % 5 === 4) Object.freeze(o);
    line += attempt(() => writeStrictly(o, -round)) + String(read(o));
  }
  say(line);
}
for (const a of odd) say(attempt(() => read(a)), attempt(() => write(a, 1)), attempt(() => writeStrictly(a, 1)), attempt(() => ask(a)));

function lookUp(map, k) { return String(map[k]) + (k in map) + Object.hasOwn(map, k); }
function put(map, k, v) { map[k] = v; }
function has(list, word) { return list.indexOf(word) + ":" + list.includes(word); }
const names = ["a", "b", "toString", "__proto__", "length", "0", "12", "x y", "constructor", "-0"];
for (let round = 0; round < 40; round++) {
  const maps = [Object.create(null), {}, Object.create(Object.create(null, { b: { value: "fixed" }, a: { set(v) { this.got = v; } } })), Object.create(new Proxy({}, { get: (_, k) => "p" + String(k), has: () => true })), [1]];
  let line = "";
  for (const map of maps) {
    for (let i = 0; i < 140 * (round & 1); i++) put(map, "many" + i, i);
    for (const k of names) { line += lookUp(map, halves(k)); attempt(() => put(map, halves(k), k === "__proto__" ? null : round)); line += lookUp(map, k); if (round % 3 === 0) delete map[k]; line += lookUp(map, k); }
    if (round % 4 === 0) Object.preventExtensions(map);
    put(map, "late", 1);
    line += Object.keys(map).length + lookUp(map, "late");
  }
  say(line);
}
const words = "break case catch continue debugger default do else finally for function if return switch throw try var do".split(" ");
for (let round = 0; round < 200; round++) {
  if (round === 50) words[3] = "changed";
  if (round === 80) words.push("more");
  if (round === 110) words[0] = 5;
  if (round === 140) words.reverse();
  if (round === 170) delete words[2];
  say(["do", "continue", "changed", "more", "break", "var", "nothing", "", "try"].map(w => has(words, halves(w))).join());
}

var counter = 0;
function bump() { return ++counter; }
function callsGlobal() { return bump() + later(); }
say(attempt(callsGlobal));
globalThis.later = () => 10;
say(callsGlobal(), callsGlobal());
Object.defineProperty(globalThis, "later", { get: () => () => 20, configurable: true });
say(callsGlobal());
delete globalThis.later;
say(attempt(callsGlobal));

function few(a, b, c) { return [a, b, c, arguments.length].join(); }
function fewer(a, b, c) { return [a, b, c].join(); }
function sloppySelf() { return typeof this; }
function Made(x) { this.x = x; if (x === 2) return { x: "other" }; if (x === 3) return 5; }
function make(C, x) { return new C(x).x; }
say(few(), few(1), few(1, 2, 3, 4), fewer(), fewer(1), fewer(1, 2, 3, 4), sloppySelf(), sloppySelf.call(1), sloppySelf.call("s"), sloppySelf.call(null));
for (const C of [Made, class { constructor(x) { this.x = -x; } }, class extends Made {}, Made.bind(null, 9), Object, new Proxy(Made, {}), () => 1, 1]) say(attempt(() => [1, 2, 3].map(x => make(C, x)).join()));

function only() { return new Error().stack.split("\n").slice(1, 4).map(line => line.trim().split(" ")[1]).join(); }
function middle() { return only(); }
function outer() { return middle(); }
function whoCalls() { return whoCalls.caller === asksWho; }
function asksWho() { return whoCalls(); }
function deep(n) { return n === 0 ? 0 : 1 + deep(n - 1); }
function endless(n) { return endless(n + 1) + 1; }
say(outer(), asksWho(), deep(2000), attempt(() => endless(0)), deep(10));
console.log(out.join("\n"));

function copied(from) {
  const to = {};
  for (const k in from) if (Object.prototype.hasOwnProperty.call(from, k)) to[k] = from[k];
  return to;
}
function whileChanging(o, change) {
  const seen = [];
  for (const k in o) {
    change(o, k);
    seen.push(k, o[k], o.hasOwnProperty(k));
  }
  return seen.join();
}
function reused(o, list) {
  let k, sum = "";
  for (k in o) sum += o[k];
  for (k = 0; k < list.length; k++) sum += list[k];
  for (k in o) {
    k = 1;
    sum += list[k] + o[k];
    list[k] = sum.length;
  }
  return sum + list;
}
function beside(list, i) {
  return [list[i], list[i - 1], list[-1], list[list.length]];
}
for (let i = 0; i < 3; i++) {
  for (const from of [{ a: 1, b: 2 }, { b: 3, a: 4 }, Object.create({ p: 1 }, { q: { value: 2, enumerable: true } }), [5, 6], "xy", { get g() { return 7; }, h: 8 }, { 1: "i", z: 0 }]) {
    console.log("copied", JSON.stringify(copied(from)));
  }
  console.log("changing", whileChanging({ a: 1, b: 2, c: 3 }, (o, k) => { if (k === "a") delete o.a; }));
  console.log("changing", whileChanging({ a: 1, b: 2, c: 3 }, (o, k) => { o[k] = k; o.d = 1; }));
  console.log("changing", whileChanging({ a: 1, b: 2 }, (o, k) => Object.defineProperty(o, k, { get: () => "got" })));
  console.log("changing", whileChanging({ a: 1, b: 2 }, (o, k) => { for (const other in { x: 1, [k]: 2 }) o.last = other; }));
  console.log("reused", reused({ a: "x", 1: "y" }, [1, 2, 3]));
  const marked = Object.assign([1, , 3], { "-1": "before", "-2": "further" });
  console.log("beside", JSON.stringify([beside([], 0), beside([1, 2], 1), beside(marked, 1), beside(marked, -1), beside([1.5, 2.5], 2), beside("ab", 0)]));
}
Array.prototype[-1] = "inherited";
console.log("beside", JSON.stringify(beside([1], 0)));
delete Array.prototype[-1];
console.log("beside", JSON.stringify(beside([1], 0)));

(function () {
  var State;
  (function (State) {
    State[(State["A"] = 0)] = "A";
    State[(State["B"] = 1)] = "B";
    State[(State["C"] = 2)] = "C";
  })(State || (State = {}));
  const outer = { inner: { X: 1, Y: 2, Z: 3 }, f() { return "f"; }, g: null };
  const nameOf = s => { switch (s) { case State.A: return "a"; case State.B: return "b"; case State.C: return "c"; default: return "?"; } };
  const deep = () => [outer.inner.X, outer.inner.Y, outer.f(), outer.g, outer.Missing, Math.PI, Steady.value];
  const alias = (o, k, v) => { o[k] = v; };
  const all = () => console.log("paths", [0, 1, 2, 3].map(nameOf).join(""), JSON.stringify(deep()));
  globalThis.Steady = { value: 1, other: 2, third: 3 };
  all(); all();
  alias(State, "B", 3); all();
  alias(outer.inner, "X", "x"); all();
  alias(outer, "inner", { X: 7, Y: 8, Z: 9 }); all();
  alias(outer, "f", () => "new"); all();
  alias(outer, "Missing", 5); all();
  delete outer.inner.Y; all();
  Object.defineProperty(outer.inner, "X", { get: () => "got" }); all();
  alias(globalThis, "Steady", { value: 2 }); all();
  Object.defineProperty(globalThis, "Steady", { get: () => ({ value: 3 }), configurable: true }); all();
  delete globalThis.Steady;
  try { all(); } catch (e) { console.log(e.name); }
  globalThis.Steady = { value: 4 };
  for (let i = 0; i < 12; i++) { alias(State, "C", i); alias(outer, "g", i); alias(globalThis, "Steady", { value: i }); all(); }
  Object.setPrototypeOf(outer, { Late: 1 }); all();
})();

function factory(n) {
  const config = { Size: n, Name: "n" + n, Other: 0 };
  function a() { return config.Size; }
  function b() { return config.Name; }
  function c() {} function d() {} function e() {} function f() {}
  return () => a() + b();
}
{
  const made = [];
  for (let i = 0; i < 12; i++) made.push(factory(i));
  console.log("factory", made.map(f => f()).join(), made.map(f => f()).join());
}

function again(o, p) {
  let sum = "" + o.a + o.b;
  o.a = p.a;
  try {
    sum += p.b + p.c.d;
  } catch (e) {
    sum += "!" + o.a + p.a;
  }
  for (let i = 0; i < 3; i++) {
    const q = i & 1 ? o : p;
    sum += q.a;
    sum += q.b;
    o = q.next ?? o;
    sum += o.a + o.b;
  }
  return sum;
}
for (const [o, p] of [[{ a: 1, b: 2 }, { a: 3, b: 4, c: { d: 5 } }], [{ a: 1, b: 2, next: { a: "n", b: "m" } }, { b: 1, a: 2 }], ["text", { a: 1 }], [7, "s"], [[], () => {}], [Object.create(null), new Proxy({}, { get: (t, k) => (k === "next" ? undefined : k) })]]) {
  console.log("again", again(o, p), again(o, p));
}

class Crowded { get kind() { return "k" + this.n; } who() { return "base"; } }
Crowded.prototype.shared = null;
function meet(o) { return [o.n, o.kind, o.shared, o.lacks, o.who()].join(); }
{
  const kinds = [];
  for (let i = 0; i < 9; i++) kinds.push(class extends Crowded { constructor() { super(); this["p" + i] = i; this.n = i; } });
  const round = () => { let s = ""; for (let k = 0; k < 40; k++) for (const K of kinds) s = meet(new K()) + (s.length % 7); console.log("crowd", s); };
  round();
  Crowded.prototype.shared = 1; round();
  kinds[8].prototype.who = () => "eight"; round();
  Object.defineProperty(Crowded.prototype, "kind", { get() { return "other"; } }); round();
  Object.prototype.lacks = "no more"; round();
  delete Object.prototype.lacks; round();
  for (let i = 0; i < 8; i++) { Crowded.prototype.shared = i; round(); }
  Object.setPrototypeOf(kinds[8].prototype, { who: 0, kind: "plain" }); round();
}

function Store(n) {
  this.bytes = new Uint8Array(n);
  this.halves = new Int16Array(n);
  this.words = new Uint32Array(n);
  this.floats = new Float32Array(n);
  this.doubles = new Float64Array(n);
  this.clamped = new Uint8ClampedArray(n);
}
function fill(s, i, v) {
  s.bytes[i] = s.halves[i] = s.words[i] = s.floats[i] = s.doubles[i] = s.clamped[i] = v;
  return [s.bytes[i], s.halves[i], s.words[i], s.floats[i], s.doubles[i], s.clamped[i], s.bytes.length, s.doubles.length].join();
}
{
  const s = new Store(4);
  for (const i of [0, 3, 4, -1, 1.5, "2", "x"]) for (const v of [1, -1, 300, 70000, 2 ** 32 + 5, 1.75, NaN, -0, "9", null, { valueOf: () => 6 }]) console.log("typed", i, fill(s, i, v));
  s.bytes = s.bytes.subarray(1); s.halves = [1, 2]; s.words = new Int8Array(4); s.floats = "text"; s.doubles = new Float64Array(0);
  console.log("typed", fill(s, 1, 200), fill(s, 3, -7));
  const t = new Store(2);
  t.bytes.buffer.transfer();
  console.log("typed", fill(t, 1, 5));
}

{
  const kOne = Symbol("one"), kTwo = Symbol("two"), FIRST = 0;
  const by = (o, k) => { const key = k; o[kOne] = (o[kOne] | 0) + 1; return [o[kOne], o[kTwo], o[FIRST], o[key]].map(String).join(); };
  const itself = { [kTwo]: kTwo };
  for (const o of [{}, { [kOne]: 5 }, Object.create(itself), itself, [9], Object.freeze({ [kOne]: 1 })]) console.log("symbols", by(o, kOne), by(o, kTwo), by(o, 0));
  const make = () => class { #p = 1; static read(o) { try { return o.#p++; } catch (e) { return e.name; } } };
  const A = make(), B = make(), a = new A(), b = new B();
  console.log("private", A.read(a), B.read(b), A.read(b), B.read(a), A.read(a), B.read(b));
}

function chained(seed) {
  const early = () => { try { return which(1); } catch (e) { return e.name; } };
  console.log("chains", early());
  const ONE = 1, TWO = 2, TEXT = "te" + "xt".repeat(1), THING = { seed }, MARK = Symbol("mark"), T = { a: { n: 1 }, b: { n: 2 }, c: "c", d: 4, e: seed }, N = { In: { P: 1, Q: 2, R: 3, S: 2, U: 1.5 } };
  function which(x) { switch (x) { case ONE: return "one"; case TWO: return "two"; case TEXT: return "text"; case THING: case MARK: return "thing"; default: return "none"; } }
  function token(x) { switch (x) { case T.a: return "a"; case T.b: return "b"; case T.c: return "c"; case T.d: return "d"; case T.e: return "e"; } return "-"; }
  function nested(x) { let r = ""; switch (x) { case N.In.P: r += "p"; case N.In.Q: r += "q"; break; case N.In.R: r += "r"; case N.In.S: r += "s"; default: r += "d"; } return r; }
  function fraction(x) { switch (x) { case N.In.P: return 1; case N.In.Q: return 2; case N.In.R: return 3; case N.In.U: return 4; case N.In.Missing: return 5; } return 0; }
  const all = () => console.log("chains", [1, 2, 3, 4, 0.5 + 0.5, 4 / 2, 1.5, -0, NaN, "text", "t" + ["ext"], "c", THING, MARK, T.a, T.b, {}, null, undefined, true, 1n, seed].map(x => which(x) + token(x) + nested(x) + fraction(x)).join());
  const put = (o, k, v) => { o[k] = v; };
  all(); all();
  put(T, "d", 3); all();
  put(N.In, "Q", 4); all();
  put(N, "In", { P: 3, Q: 1, R: 2, S: 9, U: 7 }); all();
  delete T.a; all();
  Object.defineProperty(T, "b", { get() { console.log("asked"); return 2; } }); all();
  for (let i = 0; i < 12; i++) { put(N.In, "P", i); all(); }
}
chained(7);
chained("eight");

class Stored { set via(v) { this.got = v; } }
function store(o, v) { "use strict"; try { o.own = v; o.fresh = v; o.via = v; } catch (e) { return e.name; } return [o.own, o.fresh, o.got, o.via, Object.keys(o).length].join(""); }
{
  const kinds = [];
  for (let i = 0; i < 9; i++) kinds.push(class extends Stored { constructor() { super(); this["q" + i] = i; this.own = 0; } });
  const round = () => { let s = ""; for (let k = 0; k < 40; k++) for (const K of kinds) s = store(new K(), k) + (s.length % 7); console.log("stores", s, store(Object.freeze(new kinds[8]()), 1), store(Object.preventExtensions(new kinds[8]()), 1)); };
  round();
  Object.defineProperty(Stored.prototype, "via", { set(v) { this.got = -v; } }); round();
  Object.defineProperty(kinds[8].prototype, "fresh", { set(v) { this.got = "f"; }, configurable: true }); round();
  Object.defineProperty(kinds[8].prototype, "fresh", { value: "fixed", writable: false }); round();
  delete kinds[8].prototype.fresh; round();
  delete Stored.prototype.via; round();
  Object.setPrototypeOf(kinds[8].prototype, { set own(v) {}, set fresh(v) { this.got = "p"; } }); round();
}

function holes(how) {
  const tell = f => { try { return f(); } catch (e) { return e.name; } };
  const out = [];
  function early() { return a; }
  function byWay() { return indirect(); }
  function indirect() { return b; }
  function late() { return c; }
  function own() { return d; }
  out.push(tell(early), tell(byWay), tell(() => viaArrow()));
  function viaArrow() { return e; }
  let a = 1, b = 2, c = 3, d = tell(own), e = 5;
  out.push(late(), d, early(), byWay(), viaArrow());
  switch (how) {
    case 0:
      let s = 6;
      function inCase() { "use strict"; return s; }
      out.push(tell(inCase));
    case 1:
      out.push(tell(inCase));
  }
  for (let i = 0; i < 2; i++) {
    if (i) out.push(tell(kept));
    const l = i;
    function inLoop() { return l; }
    var kept = inLoop;
  }
  class K { static x = tell(fromClass); static y() { return fromClass(); } }
  function fromClass() { return z; }
  const z = 7;
  out.push(K.x, K.y());
  return out.join();
}
function mapped(g) { let r; try { r = arguments[0](); } catch (e) { r = e.name; } let x = 1; function g() { return x; } return r + g(); }
function evaluated() { let r; try { r = eval("g" + "()"); } catch (e) { r = e.name; } let x = 1; function g() { return x; } return r + g(); }
function annexed() { let r; { function g() { return x; } } try { r = g(); } catch (e) { r = e.name; } let x = 1; return r + g(); }
console.log("holes", holes(0), holes(1), mapped(0), evaluated(), annexed());

function named(extra) {
  const m = /(a)|(b)|(c)/.exec("xc"), at = m.findIndex((e, i) => i > 0 && e !== undefined);
  const gone = m.splice(0, at);
  return JSON.stringify([Object.entries(Object.assign(m, extra)), gone, gone.constructor === Array, Object.entries(Object.assign([1, 2, 3], extra)), { ...extra }]);
}
{
  const round = () => { for (let i = 0; i < 3; i++) console.log("named", named({ rule: i, type: "t" }), named({ length: 1, more: i }), named({ index: 9, name: i }), named({ 0: "z" })); };
  round();
  Object.defineProperty(Array.prototype, "rule", { set(v) { this.seen = v; }, configurable: true }); round();
  delete Array.prototype.rule; round();
  Object.defineProperty(Array, Symbol.species, { value: class extends Array {}, configurable: true }); round();
  Object.defineProperty(Array, Symbol.species, { get() { return this; }, configurable: true });
  const below = (p, d) => { try { const o = Object.create(p, d); return JSON.stringify([Object.getOwnPropertyDescriptors(o), o.up]); } catch (e) { return e.name; } };
  console.log("below", below({ up: 1 }, { parent: { value: 2 } }), below(null, { 0: { value: 2 } }), below({}, { a: 1 }), below({}, { a: { get value() { return 3; }, enumerable: true } }), below({}, { a: {}, b: { value: 1 } }));
}

{
  const many = /(a(b)?c)|(a(b)(x))|(ab)|(?:(1)|(2)|(3)|(4))+z|((q)|(r))s|(?=(k))k|(u)(v)?|(w*)!|()\./g, seen = [];
  for (let i = 0; i < 3; i++) for (const s of ["abc abx ab ac", "1234z 12 43z", "qs rs qr", "kk uv u", "ww! ! .", "zabxq1z中ac"]) seen.push(JSON.stringify([...s.matchAll(many)]));
  console.log("wiped", seen.slice(12).join());
}
for (const [n, k] of [[40, 20], [40, 39], [40, 40], [40, 99], [31, 16], [33, 16], [200, 150]]) { const a = Array.from({ length: n }, (_, i) => i), b = a.splice(0, k); a.push("a"); b.push("b"); console.log("front", a.join(""), b.join("")); }

function mapOf(proto, n) { const m = Object.create(proto); for (let i = 0; i < n; i++) m["k" + i] = i; delete m.k1; return m; }
function probe(m, i) {
  "use strict";
  const k = "k" + i, long = "a text that is too long to be copied " + i, wide = ("中k" + i).slice(1), out = [m[k], k in m, Object.hasOwn(m, wide), m[wide], m[long], "to" + "String" in m, typeof m["value" + "Of"]];
  try { m[long] = i; m[wide] = -i; m["s" + "et"] = i; m["fi" + "xed"] = i; } catch (e) { out.push(e.name); }
  return out.join() + m[long] + m[k] + m.seen + m["" + i] + m[""];
}
for (const n of [3, 200, 700]) {
  const above = { set set(v) { this.seen = v; }, k9999: "up" }, fixed = Object.defineProperty({}, "fixed", { value: 1 });
  for (const m of [mapOf(null, n), mapOf(Object.prototype, n), mapOf(above, n), mapOf(fixed, n), mapOf(new Proxy({}, { get: (t, k) => "p" + String(k), has: () => true }), n), Object.preventExtensions(mapOf(null, n)), Object.freeze(mapOf(null, n)), mapOf([1, 2], n)])
    console.log("maps", [0, 1, 2, 2, 150, 699, 9999].map(i => probe(m, i)).join(" "), m["len" + "gth"], Object.keys(m).length);
}
console.log("places", (() => {
  const out = [], words = ["a", "bb", "", "the", "theth", "é", ",", ",,", "0123456789abcdefg", "x".repeat(70)];
  let x = 7, text = "";
  for (let i = 0; i < 3000; i++) text += words[(x = (x * 1103515245 + 12345) & 0x7fffffff) % 9 + (x % 50 === 0 ? 1 : 0)] + (x & 256 ? "," : " ");
  const sum = list => list.length + ":" + list.reduce((h, s) => (h * 31 + s.length * 7 + (s.charCodeAt(0) | 0)) | 0, 0);
  for (const s of [text, text.slice(3, 5000), text.slice(0, 70), ",".repeat(2500), "ab".repeat(1500), text + "中", "aaa".repeat(700)]) {
    for (const what of [",", " ", "the", ",,", "ab", "aba", "aa", "0123456789abcdef", "0123456789abcdefg", "é", "中", "zz"]) {
      const parts = s.split(what);
      parts[0] = "changed";
      out.push(sum(parts), sum(s.split(what)), sum(s.split(what)), sum(s.split(what, 5)), s.split(what).join(what) === s);
      for (const by of ["", "-", "long enough to be longer", "中", "$&$&", "y".repeat(300)]) out.push(sum([s.replaceAll(what, by)]), s.replaceAll(what, by).slice(-9));
    }
  }
  for (const s of ["", " ", "a", " a", "a ", "\xa0a", "a\xa0", "\ta\n", "a b", "中", " 中 ", "﻿a", (" " + text).slice(0, 100), text.slice(1, 100)]) out.push(s.trim().length);
  const holes = [1, , 3], nested = [holes, [[4, , [5]]], 6, , [], [1.5, 2.5], new Proxy([7, 8], {})];
  out.push(JSON.stringify([nested.flat(), nested.flat(0), nested.flat(2), nested.flat(Infinity), nested.flatMap(v => v), [...holes, 1, ...holes, , 2], Array.from(holes)]));
  const grows = [1, 2, [3]];
  out.push(JSON.stringify(grows.flat({ valueOf: () => (grows.push(4), 0) })), JSON.stringify(grows.flatMap((v, i, all) => all)));
  for (const n of [0, 1, 31, 32, 33, 64, 65, 200]) {
    for (const [from, to] of [[0, n], [3, n - 2], [n >> 1, n], [5, 4]]) out.push(new Array(n).fill(0).fill("s", from, to).join(""));
  }
  const queue = Array.from({ length: 700 }, (_, i) => i);
  let seen = 0;
  for (let i = 0; i < 300; i++) { queue.unshift(-i); for (let k = 0; k < i % 50; k++) seen = (seen * 3 + queue[k * 13]) | 0; }
  out.push(seen, queue.length, queue[999], queue[1000]);
  return out.join();
})());
console.log("few", (() => {
  const out = [], keys = [0, -0, NaN, "a", "a" + "b".slice(1), 1.5, 2n, 2n ** 70n, undefined, null, out, Symbol.iterator, 1, "1"];
  for (let n = 0; n < 7; n++) {
    for (const asked of [0, 3, 40]) {
      const m = new Map(), s = new Set();
      for (let i = 0; i < n; i++) m.set(keys[(i * 3 + n) % keys.length], i), s.add(keys[(i * 5 + n) % keys.length]);
      const it = m.values(), first = it.next().value;
      m.delete(keys[n]), s.delete(keys[(n + 5) % keys.length]);
      let seen = "";
      for (let k = 0; k < asked; k++) seen += +m.has(keys[k % keys.length]) + "" + +s.has(keys[k % keys.length]) + m.get(keys[k % keys.length]);
      for (let i = 0; i < n; i++) m.set(keys[i], -i), s.add(keys[i]), i & 1 && (m.delete(keys[i - 1]), s.delete(keys[i - 1]));
      out.push(first, seen, [...it].join(), m.size, s.size, [...m.values()].join(), [...s].map(String).join().length, [...new Map(m).keys()].length, [...s.values()].length);
      m.clear(), m.set(1, 2), out.push(m.get(1), m.has(0), new Set(s).size, s.isSubsetOf(s), s.union(s).size, s.difference(s).size);
    }
  }
  const up = Array.from({ length: 100 }, (_, i) => i), mixed = up.map(i => (i * 37) % 100 - 50);
  for (const a of [up, up.toReversed(), mixed, [...up, 3], [5, ...up], up.map(i => i >> 2), up.map(i => -i >> 2), [...mixed, 0.5], [...mixed, -0, 0, -0], [...mixed, "7"], [...mixed, , 3], [2 ** 31 - 1, -(2 ** 31), ...mixed], up.slice(0, 13), up.slice(0, 12)]) {
    const pairs = a.map((x, i) => ({ x, i }));
    out.push(a.slice().sort((p, q) => p - q).map(v => (Object.is(v, -0) ? "-0" : v)).join(), a.slice().sort((p, q) => q - p).join(), a.slice().sort((p, q) => (p < q ? 1 : p > q ? -1 : 0)).join());
    out.push(pairs.slice().sort((p, q) => (p.x < q.x ? -1 : p.x > q.x ? 1 : 0)).map(p => p.i).join(), pairs.slice().sort((p, q) => (p.x < q.x ? 1 : p.x > q.x ? -1 : 0)).map(p => p.i).join());
  }
  out.push([0, 9, 10, 99, 100, -1, -10, 999999999, 1000000000, 2147483647, -2147483648, "s", null].join("-"), JSON.stringify([...Map.groupBy(up, i => i % 3).keys()]), JSON.stringify(Object.groupBy("abca", c => c)));
  for (const re of [/^(a+)+b/, /(x+x+)+y/, /(a|ab)+(c|bc)+d/i, /(?:a+)+b(?:c+)+d/g, /^(\w+\s?)+$/, /(a*)*b/, /(a+)+\d/, /z(a+)+bc/y, /(a+)+(?=b)/, /(é+)+中/]) {
    for (const s of ["", "aaaa", "aaab", "xxxxy", "xxxx", "ababcd", "ABABCD", "aabccd aabcd", "aaaa b", "zaabc", "zaab", "a".repeat(14) + "c" + "aab", "éé中", "éé", "a".repeat(10) + "-".repeat(1200) + "ab"]) out.push(JSON.stringify([s.match(re), s.replace(re, "[$1]").length]));
  }
  return out.slice(0).map(String).join();
})());
console.log("all", (() => {
  const exec = RegExp.prototype.exec, out = [], all = (s, from) => { let t = ""; const re = /(\w)(\d*)|(?:)/g; re.lastIndex = from; for (const m of s.matchAll(re)) t += m.index + ":" + m[0] + m[2] + m.length + ","; return t + re.lastIndex; };
  const points = s => { let t = ""; for (const m of s.matchAll(/x*/gu)) t += m.index + "."; return t; };
  const kept = s => { const it = s.matchAll(/a(b)?/g), first = it.next(), rest = []; for (const m of it) { rest.push(m); if (rest.length > 1) break; } return JSON.stringify([first, rest, it.next(), it.next(), [...it]]); };
  class Other extends RegExp { static get [Symbol.species]() { return function () { const r = /(?:)/; r.lastIndex = -3; let n = 0; return Object.assign(r, { exec(s) { return n++ < 2 ? RegExp.prototype.exec.call(this, s) : null; } }); }; } }
  for (let round = 0; round < 30; round++) {
    for (const s of ["", "a1 b22", "é中z9", "😀x😀", "ab a ab ab", "a".repeat(round)]) out.push(all(s, [0, 2, -1, 99][round & 3]), points(s), kept(s));
    out.push([..."ab".matchAll(new Other("", "g"))].length, attempt(() => "a".matchAll(/a/)), [..."a.b".matchAll(".")].length);
    if (round === 28) RegExp.prototype.exec = function () { return null; };
  }
  RegExp.prototype.exec = exec;
  return out.join();
})());
console.log("flat", (() => {
  const out = [], revoked = Proxy.revocable([], {});
  revoked.revoke();
  class Sub extends Array {}
  const kinds = [x => [x, x + 1], x => x, x => [], x => [, x], x => [[x]], x => new Proxy([x, 7], {}), x => ({ length: 1, 0: x }), x => [x / 2], x => revoked.proxy, (x, i, all) => all, (x, i, all) => (all.pop(), x)];
  for (let round = 0; round < 3; round++) {
    for (const f of kinds) for (const a of [[], [1, 2, 3], [1, , 3], [1.5, 2.5], Sub.of(1, 2)]) out.push(attempt(() => { const r = a.flatMap((x, i, all) => f(x, i, all)); return r.constructor.name + JSON.stringify(r); }));
    const o = { length: 4 };
    out.push(Array.from(o, (v, i) => (i === 1 && (o[2] = "late"), v)).join(), Array.from({ length: 3, 1: "one" }, v => v).join());
    out.push(Array.from({ length: 4 }, (v, i) => (i === 1 && round === 2 && (Object.prototype[2] = "above"), v)).join());
    const p = { length: 3 };
    out.push(Array.from(p, (v, i) => (i === 0 && Object.setPrototypeOf(p, ["a", "b", "c"]), v)).join());
  }
  delete Object.prototype[2];
  return out.join();
})());

function trapped(n) {
  const log = [];
  const fixed = Object.defineProperty({ a: 1 }, "b", { value: 2 });
  const handler = { get: (o, k, r) => (k === "c" ? r === p : o[k]), set(o, k, v) { o[k] = v + 1; return v !== 7; } };
  const p = new Proxy({ a: 1, b: 2 }, handler), q = new Proxy(fixed, { get: (o, k) => (n > 50 ? 3 : o[k]), set: () => true });
  const { proxy, revoke } = Proxy.revocable({ a: 5 }, { get(o, k) { if (n > 60) revoke(); return o[k]; } });
  let s = 0;
  for (let i = 0; i < n; i++) {
    p.a = i;
    s += p.a + p.b + p.c;
    if (i === 55) handler.get = () => 1;
    if (i === 58) delete handler.set;
    try { s += q.b + proxy.a; } catch (e) { log.push(e.name); }
    try { q.b = i & 2; } catch (e) { log.push(e.name); }
    try { (function () { "use strict"; p.b = i & 7; })(); } catch (e) { log.push(e.name); }
  }
  return s + " " + log.length;
}
console.log("trapped", trapped(40), trapped(45), trapped(70));

class Low { set v(x) { this.w = x; } get v() { return this.w; } set u(x) { this.t = x; } }
class Middle extends Low {}
class High extends Low { set v(x) { super.v = x + 1; super.z = x; } get v() { return super.v; } key(k, x) { super[k] = x; } }
class Higher extends Middle { set v(x) { super.v = x + 2; } get v() { return super.v; } }
function above(n) {
  const a = new High(), b = new Higher();
  let s = 0;
  for (let i = 0; i < n; i++) {
    a.v = i; b.v = i; a.key(i & 1 ? "u" : "", i);
    s += a.v + b.v + a.z + (a.t | 0);
    if (n > 60 && i === 30) Object.defineProperty(Low.prototype, "v", { set(x) { this.w = -x; }, get() { return this.w; }, configurable: true });
    if (n > 80 && i === 50) Object.defineProperty(Low.prototype, "v", { value: 9, writable: true });
    if (n > 80 && i === 70) Object.setPrototypeOf(High.prototype, { set v(x) { this.w = 5; } });
  }
  return s;
}
console.log("above", above(50), above(70), above(90));

function unsigned(a, h, n) {
  for (let k = 0; k < n; k++) for (let i = 0; i < a.length; i++) h = (Math.imul(h, 16777619) ^ a[i]) >>> 0;
  return h;
}
function passed(x) { return x > 3e9 ? x : -1; }
function unsignedUses(n) {
  let h = 2166136261, g = 0, s = 0;
  const seen = {}, list = [], words = new Uint32Array(4);
  for (let i = 0; i < n; i++) {
    h = (h ^ (h << 13)) >>> 0; h = (h ^ (h >>> 17)) >>> 0; h = (h ^ (h << 5)) >>> 0;
    g = i & 1 ? h : i & 2 ? -i : words[i & 3];
    words[i & 3] = h; list[i & 7] = h; seen[h % 5] = g;
    s += passed(h) + (h % 7) + (h === g ? 1 : 0) + h / 2 + (h + "").length + (h > 2147483647 ? 1 : 0);
  }
  return [h, g, s, list.join(), JSON.stringify(seen)].join(" ");
}
console.log("unsigned", unsigned(new Int32Array([1, -2, 3]), 0, 50), unsigned([5, 6], 4e9, 50), Object.is(unsigned([], -0, 50), -0), unsigned([1], 0.5, 3), unsigned([], 2 ** 40, 3), unsignedUses(300));

function moved(n) {
  const a = Uint8Array.from({ length: 100 }, (_, i) => i), words = new Int32Array(new SharedArrayBuffer(16)), log = [];
  for (let i = 0; i < n; i++) {
    try { a.set(a.subarray(i % 9, (i % 9) + (i % 41)), i % 70); } catch (e) { log.push(e.name); }
    try { log.push(Atomics.add(words, i % 5, i * 1e8 | 0) + Atomics.sub(words, 1, -2147483648) + Atomics.load(words, i & 3) + Atomics.store(words, 2, i > 90 ? 2.5 : i) + Atomics.exchange(words, 3, i)); } catch (e) { log.push(e.name); }
  }
  a.set(new Uint8Array(9)); a.set([1, 2], 98); a.set(new Int16Array([300, -1, 3, 4, 5, 6, 7, 8]), 20);
  return a.join() + log.join();
}
console.log("moved", moved(100));

function executors(n) {
  const log = [], kept = [];
  for (let i = 0; i < n; i++) {
    const p = new Promise((yes, no) => {
      if (i % 7 === 3) throw i;
      if (i % 7 === 4) { yes(i); throw 1; }
      if (i % 7 === 5) return no(i), yes(0);
      if (i % 7 === 6) return void kept.push(yes);
      yes(i > 60 ? { then(f) { f(-i); } } : i); yes(1); no(2);
    });
    p.then(v => log.push(v), e => log.push("!" + e));
    try { null.x; } catch (unused) { log.push("n"); }
    try { undefined.y; } catch (e) { log.push((() => e.message.length)()); }
  }
  kept.forEach((f, i) => f(f.length + f.name + i));
  Promise.resolve().then(() => 0).then(() => 0).then(() => 0).then(() => console.log("executors", log.join("")));
}
executors(70);
console.log("powers", [0, 1, 30, 31, 32, 53, -1, 0.5, NaN].map(k => 2 ** k + " " + ((k * 1.5) % 7.25) + " " + (-k % 2.5) + " " + (1e300 % (k + 0.1))).join());

function counted(a, n, start, by) {
  let x = start, y = start, z = start, w = -start;
  for (let i = 0; i < n; i++) {
    const v = a[i & 7];
    if (v > 3) x++;
    if (v & 1) y += v;
    if (!(v < 5)) z += by;
    if (v === 2) w -= by;
  }
  return [x, y, z, w].join();
}
for (let k = 0; k < 30; k++) counted([1, 2, 3, 4, 5, 6, 7, 8], 100, k, 3);
console.log("counted", counted([8, 7, 6, 5, 4, 3, 2, 1], 50, 5, -7), counted([1, 2, 3, 4, 5, 6, 7, 8], 40, 2147483640, 3), counted([1, 2, 3, 4, 5, 6, 7, 8], 40, -2147483640, -3), counted([2, 2, 9, 9, 1e9 + 1, 0, 0, 0], 30, 7, 2147483647));

function loses(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = { a: 1, b: 2, c: 3, d: i }, p = Object.defineProperty({ a: 1 }, "b", { value: 2, enumerable: true }), q = Object.create(o);
    p.c = 3;
    out.push(delete o.b, delete p.b, delete p.a, delete o[i & 1 ? "c" : "b"], q.b, q.d, delete o.d, q.d, Object.keys(o) + "", Object.keys(p) + "");
    out.push(Math.max(i, 2.5, -0), Math.min(i, 0, -0), Math.max(...[i, NaN, 1]), Math.max(), Math.min("3", i), Math.floor(i / 3), Math.floor(-i / 3), Math.abs(-i), Math.abs(i - 2147483648));
  }
  return out.map(v => (Object.is(v, -0) ? "-0" : v)).join();
}
console.log("loses", loses(40));

function truths(a, b, s) { return [(a > b) - (a < b), (a > b) + (a < b), a + (a > b), (a === b) + s, s + (a < b), a * (a > b), (a > b) * -1, 0.5 - (a > b), (a > b) + null, (a < b) + undefined]; }
for (let k = 0; k < 40; k++) truths(k, 20, k);
console.log("truths", [[1, 2, 3], [2, 1, "x"], [2147483647, 1, {}], [1.5, 1.5, [7]], ["a", "b", null], [-1, 0, -0]].map(v => truths(...v).map(x => (Object.is(x, -0) ? "-0" : String(x))).join()).join(" "));
try { truths(1n, 2, 3); } catch (e) { console.log(e.message); }

function listed(all, other) {
  const out = [];
  for (const o of all) for (let k in o) {
    out.push(o[k], other[k], o.hasOwnProperty(k), Object.hasOwn(other, k));
    if (o.drop === k) delete o[k];
    if (o.more === k) o.z = 1;
    for (const inner in other) out.push(o[k], o[inner]);
    if (o.turn === k) k = "a";
    out.push(o[k], o.hasOwnProperty(k));
  }
  return out.join();
}
for (let k = 0; k < 40; k++) listed([{ a: k, b: 2 }, { b: 1, a: 3, c: 4 }], { a: 5, b: 6 });
console.log("listed", listed([{ a: 1, b: 2 }, { a: 1, drop: "drop", c: 3 }, { more: "more", a: 2 }, { a: 7, turn: "turn" }, { get a() { return 9; } }, Object.create({ a: 1 }), "xy", [4, 5]], { b: 6, a: 5 }));

function* upTo(n, fails) {
  try {
    for (let i = 0; i < n; i++) yield i === fails ? fails.x.y : i;
  } finally {
    upTo.ended++;
  }
}
upTo.ended = 0;
function spreadOut(f, n, fails) {
  try {
    return [n, ...f(n, fails), ...f(2), "end"].join() + Math.max(...f(n)) + [...f(0)].length;
  } catch (e) {
    return e.name;
  }
}
for (let k = 0; k < 40; k++) spreadOut(upTo, k & 7);
const changed = n => Object.assign(upTo(n), { next: () => ({ done: true }) }), other = n => Object.assign(upTo(n), { [Symbol.iterator]: () => [7, 8].values() });
console.log("spread out", [upTo, n => [n, , n], n => "ab".repeat(n), n => new Set([n]), changed, other, n => n, n => { const g = upTo(n); g.next(); return g; }].map(f => spreadOut(f, 3)).join(" "), spreadOut(upTo, 3, 1), upTo.ended);

function icy(a, i) {
  const out = [a[i], a.length, i in a, a.includes(2), a.indexOf(3), a.lastIndexOf(2), a.at(-1), a.slice(1), a.concat(a, 9), [0].concat(a), [1.5].concat(a), a.join("-"), String(a), [...a, i]];
  for (const x of a) out.push(x);
  for (const k in a) out.push(k);
  const [x, y, ...rest] = a;
  a.forEach((v, k, all) => out.push(v, k, all === a));
  out.push(x, y, rest, a.map(v => v + 1), a.filter(v => v > 1), a.reduce((s, v) => s + v, ""), a.find(v => v === 2), a.some(v => v === 3), a.toSorted(), a.toReversed(), a.with(0, 7), a.flat());
  out.push(Object.keys(a), Object.entries(a), JSON.stringify(a), Math.max(...a), Math.min.apply(null, a), Array.from(a), new Set(a).size, [...a.entries()], Object.isFrozen(a), Object.isSealed(a), { ...a });
  return JSON.stringify(out);
}
function melt(a, how) {
  "use strict";
  try {
    return String(how(a)) + JSON.stringify([a, Object.getOwnPropertyDescriptors(a), Object.isFrozen(a), Object.isExtensible(a)]) + icy(a, 1);
  } catch (e) {
    return e.name + ": " + e.message + icy(a, 0);
  }
}
for (let k = 0; k < 40; k++) icy(Object.freeze([1, 2, 3, k]), k & 3);
const parts = (strings, ...values) => strings;
console.log("icy", [Object.freeze([1, 2, 3]), [1, 2, 3], Object.freeze([1.5, 2]), Object.freeze([1, , 3]), Object.freeze(Object.assign([2], { x: 1 })), Object.seal([1, 2]), parts`a${1}\n${2}`].map(a => icy(a, 1) + icy(a, 5) + icy(a, -1)).join("\n"));
console.log("icy", [a => { "use strict"; a[0] = 5; }, a => (a[0] = 5), a => { "use strict"; a[3] = 5; }, a => a.push(1), a => a.pop(), a => a.shift(), a => a.unshift(1), a => a.sort(), a => a.reverse(), a => a.fill(0), a => a.splice(0, 1),
  a => a.copyWithin(0, 1), a => { "use strict"; a.length = 0; }, a => { "use strict"; delete a[0]; }, a => delete a[7], a => Object.defineProperty(a, 0, { value: 3 }), a => Object.defineProperty(a, 0, { value: 4 }),
  a => Object.defineProperty(a, "length", { value: 3 }), a => Object.defineProperty(a, "length", { value: 1 }), a => { "use strict"; a.x = 1; }, a => Object.freeze(a), a => Object.seal(a), a => Object.preventExtensions(a),
  a => Object.setPrototypeOf(a, null), a => Object.create(a)[1], a => Reflect.set(a, 1, 1), a => Reflect.set(a, 1, 1, {}), a => Reflect.ownKeys(a), a => new Proxy(a, {})[2], a => Object.assign(a, [9]), a => [...a.values()]]
  .map(how => melt(Object.freeze([3, 1, 2]), how)).join("\n"));
const circle = [1]; circle.push(circle); Object.freeze(circle);
console.log("icy", circle.join(), String(circle), parts`x${0}y`.raw.join(), Object.isFrozen(parts`x`.raw), Reflect.ownKeys(parts`x`).join(), Object.freeze([]).length, [...Object.freeze([])].length);

function begins(s, a, b, what) {
  let n = 0;
  if (s.slice(a, b) === "let") n += 1;
  if ("function*" === s.substring(a, b)) n += 2;
  if (s.substr(a, b) !== what) n += 4;
  if (s.slice(a) === what) n += 8;
  if (s.slice(a, b) === s.slice(b, a)) n += 16;
  const m = /(\w+) (\w+)?/.exec(s);
  if (m !== null && m[1] === "let") n += 32;
  if (m !== null && m[2] === what) n += 64;
  switch (s.slice(0, 2)) { case "le": n += 128; break; case "fu": n += 256; }
  return n + "".concat(a, "px ").concat(b, what) + s.concat(what);
}
for (let k = 0; k < 40; k++) begins(k & 1 ? "let x" : "function* f", 0, k & 7, "x");
console.log("begins", ["let x", "function* f", "", "x", "l\u0435t x", "let \u20ac", "a".repeat(200) + "let x", ("ab".repeat(90) + "let").slice(180), "let ".repeat(9) + "x"]
  .map(s => [[0, 3, "x"], [0, 9, "f"], [4, 5, "x"], [4, 9, "\u20ac"], [-5, -2, "let x"], [3, 0, ""], [0, 200, "a".repeat(200)], [0.5, NaN, 3], [9, 99, undefined]].map(([a, b, what]) => begins(s, a, b, what).slice(0, 20)).join()).join("\n"));

function byConstants(o, early) {
  const read = () => o[late], make = () => ({ [late]: 1 }), out = [];
  if (early) for (const f of [read, make, () => (o[late] = 1), () => delete o[late], () => o?.[late], () => null[late]]) try { out.push(f()); } catch (e) { out.push(e.name); }
  const late = "late", size = "length", up = "__proto__", one = "1", none = "";
  o[late] = (o[late] | 0) + 1;
  o[late] += 2, o[late]++;
  const made = { [late]: () => 1, [up]: 5, [one]: 2, [none]: 3, [size]: class {} };
  { const late = "other"; o[late] = 7; }
  out.push(read(), make().late, o[size], o[up] === Object.getPrototypeOf(o), o[one], o[none], made[late].name, made[size].name, Object.keys(made), made[late](), o.other, late in o, delete o[late], o[late]);
  with ({ late: "other" }) out.push(o[late]);
  return out.join();
}
for (let k = 0; k < 40; k++) byConstants({ late: k }, false);
console.log("constants", [{}, { late: 2 }, [5, 6], () => 1, new Proxy({}, { get: (t, k) => String(k) })].map(o => byConstants(o, false) + byConstants(o, true)).join(" "));

function rests(k, c) {
  const m = (1n << k) - c;
  let seed = 88172645463325252n, wrong = 0, sum = 0n;
  const some = bits => { let x = 1n; while (x >> bits === 0n) x = (x << 61n) ^ (seed = BigInt.asUintN(64, seed * 6364136223846793005n + 1442695040888963407n)); return BigInt.asUintN(Number(bits), x); };
  const all = [m, m - 1n, m + 1n, 2n * m - 1n, 1n << k, (1n << k) - 1n, m * m, m * m - 1n, (m - 1n) * (m - 1n), (1n << (2n * k)) - 1n, (1n << (4n * k)) - 1n, (1n << (k + 64n)) - 1n, m ** 5n + 3n];
  for (let i = 1n; i < 24n; i++) all.push(some(k + i * (k / 8n)), some(k / 2n) * m + some(i));
  for (const a of all) for (const x of [a, -a]) sum ^= x % m, wrong += x - (x / m) * m === x % m && x % -m === x % m ? 0 : 1;
  return wrong + ":" + (sum % 1000003n);
}
console.log("rests", [129n, 130n, 191n, 192n, 193n, 255n, 256n, 521n, 2048n].map(k => [1n, 19n, 0x1000003d1n, 2n ** 63n, 2n ** 64n - 1n, 2n ** 64n, 2n ** 64n + 1n].map(c => rests(k, c)).join()).join(" "));

const hexes = ["0123456789abcdefABCDEF0123456789", "f".repeat(64), "00000000000000001" + "0".repeat(16), "abc" + "9a".repeat(24)];
const spoilt = [..."/:@G`g \x80\xb0\xe1\u0130"].flatMap(c => [0, 7, 8, 15, 20].map(at => { try { return BigInt("0x" + hexes[0].slice(0, at) + c + hexes[0].slice(at + 1)); } catch (e) { return e.name[0]; } }));
console.log("hexes", hexes.map(h => BigInt("0x" + h) + "/" + BigInt(("x".repeat(200) + "0X" + h.repeat(9)).slice(200)).toString(16).length).join(), spoilt.join(""), [2n ** 64n, -(2n ** 64n), 2n ** 128n - 1n, 2n ** 65n - 1n].map(n => [n + 1n, n - 1n, n++, n--, --n, 5n - n, n + (2n ** 64n - 1n)]).join());

const uncurry = f => Function.prototype.call.bind(f);
function uncurried(at, own, more, log, f) {
  try {
    return [at("abc", 1), own({ a: 1 }, "a"), more({ n: 2 }, 3, 4), more(), log(9, 2), Reflect.apply(f, 1, []), Reflect.apply(f, 2, [3]), Reflect.apply(f, 3, [4, , 5]), Reflect.apply(f, 4, [5, 6, 7, 8])].join();
  } catch (e) {
    return e.name;
  }
}
const usual = [uncurry("".charAt), uncurry({}.hasOwnProperty), uncurry(function (a, b) { "use strict"; return this?.n + a + b; }), Math.max.bind(Math), function () { "use strict"; return this + ":" + [...arguments]; }];
for (let k = 0; k < 40; k++) uncurried(...usual);
console.log("uncurried", [usual[0], usual[2], usual[3], uncurry(5), uncurry(class {}), Function.prototype.call.bind("".concat, "x"), Function.prototype.apply.bind(Math.min), uncurry(usual[0]), new Proxy(() => 1, {}), 7]
  .map(other => usual.map((_, i) => uncurried(...usual.with(i, other))).join("|")).join("\n"));

class HeirA extends Array {}
class HeirM extends Map { set(k, v) { return super.set(k, v + 1); } }
class HeirS extends Set { add(v) { return super.add(v + 1); } }
function heirs(a) {
  const out = [];
  try {
    for (const x of a) out.push(x);
    const [first] = a;
    out.push(first, [...a].length, Array.from(a).length, new Set(a).size, Math.max(...a), new HeirS(a).size);
  } catch (e) {
    out.push(e.name);
  }
  return out.join();
}
const someHeirs = () => [HeirA.of(1, 2), new HeirM([[1, 2]]), new HeirS([3, 4]), Reflect.construct(Set, [], HeirM), Reflect.construct(Uint8Array, [2], HeirA), Reflect.construct(Array, [5, 6], HeirS), Object.assign(HeirA.of(1), { *[Symbol.iterator]() { yield 9; } })];
for (let k = 0; k < 40; k++) someHeirs().slice(0, 3).map(heirs);
console.log("heirs", someHeirs().map(heirs).join("|"));
for (const c of [HeirA, HeirM, HeirS]) c.prototype[Symbol.iterator] = function* () { yield 7; };
console.log("heirs", someHeirs().map(heirs).join("|"));
for (const c of [HeirA, HeirM, HeirS]) delete c.prototype[Symbol.iterator], Object.setPrototypeOf(c.prototype, { [Symbol.iterator]: () => [8].values(), __proto__: Object.getPrototypeOf(c.prototype) });
console.log("heirs", someHeirs().map(heirs).join("|"));

function reactive(o, log) {
  for (const key of Object.keys(o)) {
    let v = o[key];
    Object.defineProperty(o, key, { get() { log.push("g" + key); return v; }, set(x) { log.push("s" + key); v = x; }, enumerable: true, configurable: true });
  }
  return o;
}
function owned(o, x) {
  "use strict";
  try {
    o.a = x;
    return [o.a + o.b, o.a, Object.keys(o), JSON.stringify(Object.getOwnPropertyDescriptor(o, "b"))].join();
  } catch (e) {
    return e.name;
  }
}
for (let k = 0; k < 40; k++) owned(reactive({ a: k, b: 2 }, []), k);
const seen = [], redefined = (o, key, d) => Object.defineProperty(o, key, d);
console.log("owned", [reactive({ a: 1, b: 2 }, seen), reactive({ b: 1, a: 2, c: 3 }, seen), { a: 1, b: 2 }, { get a() { return 5; }, b: 1 }, { set a(x) { this.b = x; } }, Object.create(reactive({ a: 3, b: 4 }, seen)),
  Object.freeze(reactive({ a: 1, b: 2 }, seen)), redefined(reactive({ a: 1, b: 2 }, seen), "a", { value: 3 }), redefined({ a: 1, b: 2 }, "a", { writable: false }), redefined({ a: 1, b: 2 }, "b", { enumerable: false }),
  redefined(reactive({ a: 1, b: 2 }, seen), "a", { get: Math.random.bind.bind(Object), set: Object }), redefined(Object.preventExtensions({ a: 1, b: 2 }), "b", { writable: false }), reactive([1], seen), "text", null].map(o => owned(o, 7)).join("|"), seen.join(""));

function several(O, t, a, b) {
  try {
    return JSON.stringify([O.assign({}, a, b), O.assign(t, a, { c: 3 }, b), O.assign({ z: 0 }, a, null, b, a)]);
  } catch (e) {
    return e.name;
  }
}
for (let k = 0; k < 40; k++) several(Object, { t: k }, { a: 1, b: 2 }, { b: k });
console.log("several", [[Object, {}, { a: 1 }, { a: 2 }], [Object, 5, "ab", [7]], [Object, null, {}, {}], [Object, Object.freeze({ a: 0 }), { a: 1 }, {}], [Object, { set b(v) { this.seen = v; } }, { b: 1 }, { get b() { return 2; } }],
  [{ assign: (...all) => all.length }, 1, 2, 3], [{}, 1, 2, 3], [{ assign: Object.assign }, {}, { a: 1 }, undefined]].map(all => several(...all)).join("|"));

class Described {
  constructor(x) {
    Object.defineProperty(this, "a", { enumerable: true, configurable: true, writable: true, value: x });
    Object.defineProperty(this, "b", { value: x + 1, enumerable: !1, writable: !0 });
    Object.defineProperty(this, "c", { enumerable: true });
    this.d = 4;
  }
}
function describe(o, v) {
  try {
    const same = Object.defineProperty(o, "b", { value: v, enumerable: true }) === o;
    o.b = "changed";
    return same + JSON.stringify(Object.getOwnPropertyDescriptor(o, "b"));
  } catch (e) {
    return e.name + ": " + e.message;
  }
}
const nameless = o => Object.defineProperty(o, "f", { value: function () {} }).f.name;
const shorter = (a, value) => Object.defineProperty(a, "length", { value }).length;
function described(k) {
  const d = new Described(k);
  d.b++, d.c = 9;
  return JSON.stringify(Object.getOwnPropertyDescriptors(d)) + describe({}, k) + describe({ a: 1 }, k) + nameless({}) + shorter([1, 2, 3], k & 1);
}
for (let k = 0; k < 40; k++) described(k);
console.log("described", described(3), [new Described(1), { b: 1 }, Object.freeze({}), Object.preventExtensions({ a: 1 }), { get b() { return 1; } }, [], () => {}, 5, null].map(o => describe(o, 7)).join(" | "));
console.log("described", describe(new Proxy({}, { defineProperty: (t, k, d) => (console.log(Object.keys(d).join()), Reflect.defineProperty(t, k, d)) }), 1), describe(Object.create({ set b(v) { throw 1; } }), 2));
Object.prototype.writable = true;
console.log("described", described(5));
delete Object.prototype.writable;
Object.prototype.get = () => 1;
console.log("described", describe({}, 1));
delete Object.prototype.get;
const defineProperty = Object.defineProperty;
Object.defineProperty = (o, k, d) => (console.log(k, JSON.stringify(d)), defineProperty(o, k, d));
console.log("described", described(6));
Object.defineProperty = defineProperty;
try { console.log(new (class extends Array { length = 0; })(1, 2).length); } catch (e) { console.log("described", e.name); }
