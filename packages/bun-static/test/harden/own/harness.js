// The start of each program of cases.ts, which takes: the first case, the end, and "train", "test", "deep" or "tell".
import { AsyncLocalStorage } from "node:async_hooks";
import { writeSync } from "node:fs";
import * as path from "node:path";
import { basename, dirname, isAbsolute, join, normalize, parse, relative, resolve } from "node:path";
import { runInThisContext } from "node:vm";

// Each round has other inputs. The solver knows the kinds of all but p and q.
let i = 0, n = 0, m = 0, tick = 0, yes = true, late = false;
let s = "", t = "", u = "", w = "", name = "", re = /a/, all = /a/g;
let v, key, p, q;

let sum = 0, seed = 0, depth = 0, told = "";
const mode = process.argv[4], tells = mode === "tell";
const kept = [], box = [];
function keep(x) { kept.push(x); return 1; }
// The solver cannot tell what this returns.
const veiled = x => globalThis[mode + "!"] ?? x;
function mix(k) { sum = (Math.imul(sum, 31) + k) | 0; if (tells) told += k > 31 && k < 127 ? String.fromCharCode(k) : "<" + k + ">"; }
function say(text) { for (let k = 0; k < text.length; k += k < 300 || k > text.length - 20 ? 1 : 1 + ((text.length - k) >> 3)) mix(text.charCodeAt(k)); }
// How far a case gets before the stack ends depends on the build.
let isVague = false;
function failed(e) { e instanceof Error ? (say(e.name), isVague ||= e instanceof RangeError && /stack/.test(e.message)) : keep(e); }
function spy(...args) { kept.push(this, args); return i & 1 ? "a" : 1; }
// The seal leaves out what a module exports.
normalize.call = path.normalize.apply = spy;
function spyIterator() { kept.push(this); return [["a", 1]].values(); }
function Species(k) { const a = []; kept.push(a); return a; }
const opaque = new WeakSet([globalThis, spy, spyIterator, Species, keep, isAbsolute, normalize, Iterator.prototype, Object.getPrototypeOf([].values())]);
const hide = x => (opaque.add(x), x);

const HOOKS = ["toString", "valueOf", "toJSON", "join", "exec", "push", "add", "set", "get", "has", "keys", "slice", "map", "forEach", "includes", "m", "call",
  Symbol.toPrimitive, Symbol.hasInstance, Symbol.match, Symbol.replace, Symbol.split];
function hooked(o) {
  for (const k of HOOKS) Object.defineProperty(o, k, { value: spy, writable: true, configurable: true });
  return hide(Object.defineProperty(o, Symbol.iterator, { value: spyIterator }));
}
function accessed(o) {
  for (const k of ["a", "b", "z", 0, 1, 2, 3]) Object.defineProperty(o, k, { get: spy, set: spy, enumerable: true, configurable: true });
  return hide(o);
}
const traps = {};
for (const trap of ["get", "set", "has", "deleteProperty", "defineProperty", "getOwnPropertyDescriptor", "apply"])
  traps[trap] = (...args) => (unseen.push(args), Reflect[trap](...args));
// For what an engine may call more or less often. Only the checker looks at it.
const unseen = [];
function hold(x) { unseen.push(x); }
const proxy = x => hide(new Proxy(x, traps));
const parents = [hooked({}), accessed({}), proxy({}), hooked([])];
class SubArray extends Array { constructor(...args) { super(...args); keep(this); } }
class SubMap extends Map { get(k) { return keep(k); } has(k) { return keep(k); } set(k, x) { return keep([k, x]); } }
class SubSet extends Set { has(k) { return keep(k); } add(k) { return keep(k); } }
class SubPromise extends Promise { then(f, g) { return super.then(f, g); } }
const store = new AsyncLocalStorage();
function where() { mix(store.getStore() ?? 64); }
async function after(turns) { while (turns--) await 0; return 5; }
class SubPattern extends RegExp { exec(x) { return keep(x), null; } }

const TEXTS = ["alpha beta,gamma", "some/path/to a.file", "", "a", "\u{1f600}", "\ud83d", "\xe9", "\u3042", "ab", "12", "0", "length", "  padded a text  ", "UPPER CASE ONLY",
  "/a/b/../c/", "/root/dir/base.txt", "nothing", "caf\xe9 \xdf\xff\xb5 a", "\u3042a\u{1f600}\u0130,\u03a3", '{"a":["text"]}', 'a"\n\\', "$&a$1", "a,a,a", "..", "\x1b[1ma\x1b[0m"];
const LENGTHS = [7, 13, 16, 24, 31, 40, 63, 66, 100, 127, 130, 200, 250, 260, 500, 1030, 4200];
const LONG = [70, 200, 400, 2100, 9000, 17000, 70000, 140000, 600000].map((k, at) => "".padEnd(mode === "test" || tells ? k : k & 511, TEXTS[at === 4 ? 18 : 0]));
const MANY = [2, 3, 1, 0, 5, 9, 17, 33, 70, 140, 270, 1100, 2100].map(k => (mode === "test" || tells ? k : k & 7)), FILLER = Array(20).fill(1);
// Brings a collection about.
function litter() { if (mode !== "train" && mode !== "deep" && i % 16 === 5) for (let k = 0; k < 2e4; k++) litter.last = [k, k, k, k, k, k, k, k, k, k, k, k]; }
const PATTERNS = [/a/, /a/g, /(a)(x)?/, /(?<a>.+)/s, /^[^]*$/g, /zzz/, /zzz/g, /(?:)/gu, /\s+/g, /./y, /(.)(.*)/d, /[,/]/, /\p{L}+/giu, /(?<=a)(.)\1?/g];
const GLOBALS = [/a/g, /zzz/g, /[^]+/g, /(?<a>\w)(\w*)/g, /\s/g];
const NUMBERS = [0, 1, 2, 0, -1, 3, 5, 40, 300, -300, 0.5, NaN];
const PRIMITIVES = [0, "a", undefined, 1, "", null, true, ",", -1, "0", 2.5, "$&", 2n];
const NAMES = ["a", "b", "0", "1", "length", "__proto__", "constructor", "toString", "valueOf", "toJSON", "lastIndex", "push", "m", "join", "exec"];
const KEYS = ["a", 0, 1, ...NAMES, Symbol.iterator, Symbol.toPrimitive, Symbol.isConcatSpreadable, Symbol.replace, Symbol.match];
const VALUES = [
  () => [1, 2], () => ({ a: 1 }), () => u, () => new Map([["a", 1]]), () => new Set([u]), () => x => keep(x), () => n, () => v, () => w, () => [], () => [u, , [w]],
  () => [["a", u]], () => ({ a: [], b: {} }), () => ({ 0: u, length: 1 }), () => ({ [u]: 1 }), () => Object.create(null), () => Object.freeze([1]), () => new RegExp(re),
  () => hide(function (...args) { return spy.apply(this, args); }), () => hide(spy.bind(null)), () => hide(x => x), () => hide(x => { throw x; }), () => hooked({}), () => hooked([1]), () => hooked(new Map()), () => hooked(new Set()),
  () => hooked(/a/), () => hooked(() => 1), () => accessed({}), () => accessed([]), () => proxy({}), () => proxy([1]), () => proxy(x => keep(x)), () => Object.create(parents[i & 3]),
  () => SubArray.of(1), () => new SubMap(), () => new SubSet(), () => new SubPattern("a"), () => new WeakMap(), () => new Uint8Array(2), () => Object(u.toWellFormed()),
  () => Object.assign([1], { constructor: { [Symbol.species]: Species } }), () => [1, 2].values(), () => hide({ toString() { throw 1; } }),
  () => { const g = (function* () { keep(yield 1); })(); return g.next(), g; },
  () => (ENGINE ? hide(foreign(i % 4, keep)) : 0),
];
let makeForeign;
const foreign = (k, f) => (makeForeign ??= runInThisContext("(k, f) => [[1], { set a(x) { f(x) }, m: x => f(x) }, x => f(x), new Map][k]"))(k, f);

const below = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;
function text(k) {
  k %= TEXTS.length + LENGTHS.length;
  return "" + (k < TEXTS.length ? TEXTS[k] : "x".padEnd(LENGTHS[k - TEXTS.length], TEXTS[below(2) ? 0 : below(TEXTS.length)]));
}
// "variety" bounds how many values each input has.
function setInputs(id, round, variety) {
  seed = id * 7919 + (round % variety) * 104729, below(1);
  const at = list => below(Math.min(list.length, variety + 1));
  depth = 0, i = round, tick = round & 63, late = variety > 99 && below(3) === 0, yes = variety < 3 || below(4) > 0;
  n = +NUMBERS[at(NUMBERS)], m = +NUMBERS[at(NUMBERS)], v = PRIMITIVES[at(PRIMITIVES)], key = KEYS[(round % variety) % KEYS.length], name = "" + NAMES[(round % variety) % NAMES.length];
  u = text(round % variety), w = variety > 2 && !below(5) ? "" : below(4) ? text(at(TEXTS)) : u;
  const cut = below(6) ? u.length >> 1 : below(2) * u.length;
  s = u.slice(0, cut), t = u.slice(cut);
  re = PATTERNS[at(PATTERNS)] ?? re, all = GLOBALS[at(GLOBALS)] ?? all, re.lastIndex = all.lastIndex = 0;
  p = VALUES[((round % variety) + (id % 6)) % VALUES.length](), q = VALUES[at(VALUES)]();
}

function show(x, depth) {
  if (typeof x !== "function" && (typeof x !== "object" || !x)) return say(typeof x === "string" ? x : Object.is(x, -0) ? "-0" : String(x)), mix(32);
  if (opaque.has(x) || depth > 5) return mix(63);
  mix(Array.isArray(x) ? 91 : 123);
  try {
    const parent = Object.getPrototypeOf(x);
    if (typeof x === "function") x.length || /^[A-Xa-z[]../.test(x.name) || show(x(), depth + 2);
    else if (x instanceof Error) return say(x.name), show(x.cause, depth + 1);
    else if (parent === Promise.prototype) x.then(undefined, () => {});
    else if (parent === Map.prototype || parent === Set.prototype) parent.forEach.call(x, (a, b) => (show(a, depth + 2), show(b, depth + 2)));
    else if (x instanceof Iterator) show(x.next().value, depth + 1);
    if (Array.isArray(x)) mix(x.length + +Object.hasOwn(x, "indices"));
    for (const k of Object.keys(x).slice(0, depth > 2 ? 3 : 8)) say(k), mix(58), show(Object.getOwnPropertyDescriptor(x, k)?.value, depth + 1);
  } catch { mix(33); }
  mix(125);
}
// Uses what has been dropped again.
function churn(k) {
  const a = [k, k], o = { x: k, y: a }, f = () => o.x, b = a.slice(), c = w + k, d = t + s;
  return b.map(f).length + c.charCodeAt(0) + d.charCodeAt(0) + Object.keys(o).length;
}
function review() {
  churn(-1);
  for (const x of kept.splice(0).slice(0, 12)) show(x, 0);
  show(p, 1), show(q, 2), box.length && show(box.splice(0), 1);
  if (kept.length = 0, unseen.length > 200) unseen.length = 0;
}
// Calls a function with less and less of the stack in use, until it has enough.
let attempts = 0;
function dive(f, isAsync) {
  try { if (dive(f, isAsync)) return true; } catch {}
  try { f(p); } catch (e) { return !(e instanceof RangeError) || ++attempts > 100; }
  return !isAsync || ++attempts > 60;
}
let descent = 0;
function descend(k, f) { descent++, k ? descend(k - 1, f) : f(), mix(0); }
async function atEndOfStack(cases) {
  try { descend(-1); } catch {}
  const [depth, end] = [descent - 500, Math.min(cases.length, +process.argv[3])];
  for (let from = +process.argv[2]; from < end; from += 16) {
    const ids = Array.from({ length: Math.min(16, end - from) }, (_, k) => from + k);
    descend(depth, () => ids.forEach(id => (setInputs(id, id % 52, id & 1 ? 100 : 1), attempts = 0, dive(cases[id][0], cases[id][3]))));
    await new Promise(setImmediate), review(), writeSync(1, ids.join("\n") + "\n");
  }
}
async function main(cases) {
  process.on("unhandledRejection", () => {});
  if (mode === "deep") return atEndOfStack(cases);
  for (let id = +process.argv[2]; id < Math.min(cases.length, +process.argv[3]); id++) {
    const [f, runs, variety, isAsync, rounds] = cases[id];
    sum = kept.length = 0, isVague = /^/.test("") && false;
    for (let round = 0, errors = 0; round < (mode === "train" ? runs : rounds); round++) {
      if (round < (mode === "train" ? Math.min(variety, rounds) : 52)) mode === "train" || round < 4 ? setInputs(id, round, variety) : setInputs(id, round, 100);
      try {
        if (!isAsync) keep(f(p));
        else if (mode === "train" && round) await f(p);
        // With no other job, an await may go on at once.
        else if (round % 4 === 3) try { keep(await f(p)); } finally { await beat(); }
        else for (const one of await Promise.allSettled([f(p), store.run(round, f, q), beat()])) one.status === "rejected" ? failed(one.reason) : keep(one.value);
      } catch (e) { failed(e); if (++errors > 60 && errors > 0.8 * round) break; }
      if (mode !== "train" || round < 2) review();
      else if (i++, !(round & 7)) unseen.length = kept.length = 0, p = VALUES[id % 6](), q = [];
      if (tells) writeSync(1, round + " " + told + "\n"), told = "";
    }
    if (isAsync) await new Promise(setImmediate);
    writeSync(1, id + " " + (isVague || sum) + "\n");
  }
}
// Shows in which turn something happens, and outlasts what a case has left running.
async function beat() { for (let k = 0; k < 40; k++) await (k < 4 && churn(k)), mix(46); }
