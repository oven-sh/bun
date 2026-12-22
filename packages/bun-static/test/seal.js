// For a build with --sealed: tries to change each built-in that the proofs rely on, in one way for each run, and prints what has changed.
// Without an argument, it prints the number of ways. The seal lets a member become enumerable, and the constructors of functions be hidden.

const { EventEmitter } = require("node:events");
const util = require("node:util");
const vm = require("node:vm");
const { getPrototypeOf: above, getOwnPropertyDescriptor: describe } = Object;
const { ownKeys } = Reflect;
const samples = {
  object: {},
  array: [],
  string: "",
  number: 0,
  boolean: true,
  symbol: Symbol(),
  bigint: 0n,
  function() {},
  async async() {},
  *generators() {},
  async *asyncGenerators() {},
  map: new Map(),
  set: new Set(),
  weakMap: new WeakMap(),
  weakSet: new WeakSet(),
  regexp: /a/,
  date: new Date(0),
  promise: Promise.resolve(),
  bytes: new Uint8Array(),
  values: [].values(),
  mapKeys: new Map().keys(),
  setKeys: new Set().keys(),
  letters: ""[Symbol.iterator](),
  matches: "".matchAll(/a/g),
  generator: function* () {}.prototype,
  asyncGenerator: async function* () {}.prototype,
};
const holders = new Map();
for (const [name, sample] of Object.entries(samples))
  for (let o = sample, n = 1; (o = above(o)) && !holders.has(o); n++) holders.set(o, name + "^".repeat(n));
// These may get more members.
const open = {
  Object,
  Array,
  Map,
  Promise,
  RegExp,
  Symbol,
  JSON,
  Math,
  Reflect,
  Uint8Array,
  TypedArray: above(Uint8Array),
};
for (const name in open) holders.set(open[name], name);

const f = function () {};
class Base {
  constructor(o) {
    return o;
  }
}
/** By the evaluator, and by the engine. */
const evaluated = code =>
  [code, "/* bun:jsc */" + code].map(text => (o, key) => new Function("o", "key", "f", text)(o, key, f));
const WAYS = [
  (o, key) => (o[key] = f),
  o => (o.added = f),
  (o, key) => delete o[key],
  (o, key) => Object.defineProperty(o, key, { value: f }),
  (o, key) => Object.defineProperty(o, key, { enumerable: true }),
  (o, key) => Object.defineProperties(o, { [key]: { get: f } }),
  (o, key) => o.__defineSetter__(key, f),
  (o, key) => Object.assign(o, { [key]: f }),
  (o, key) => Reflect.set({}, key, f, o),
  (o, key) => (new Proxy(o, {})[key] = f),
  (o, key) =>
    new (class extends Base {
      [key] = f;
    })(o),
  o =>
    new (class extends Base {
      added = f;
    })(o),
  (o, key) =>
    ({
      set() {
        super[key] = f;
      },
    }).set.call(o),
  o => Object.setPrototypeOf(o, { __proto__: null, added: f }),
  o => (o.__proto__ = null),
  o => Array.prototype.push.call(o, f),
  o => o.unshift(f),
  o => (o.length = 2),
  o =>
    Array.of.call(function () {
      return o;
    }, f),
  o => Error.captureStackTrace(o),
  o => EventEmitter.call(o),
  o => util.inherits({ prototype: o }, f),
  o => Object.freeze(o),
  ...evaluated("o[key] = f"),
  ...evaluated("delete o[key]"),
  ...evaluated("Object.defineProperty(o, key, { get: f })"),
  ...evaluated("Object.setPrototypeOf(o, { __proto__: null, added: f })"),
  (o, key) => vm.runInNewContext("o[key] = f", { o, key, f }),
  o => vm.runInContext("var added = 1; function toString() {}", vm.createContext(o)),
];
const MORE = [
  "added",
  "0",
  "then",
  "toJSON",
  "return",
  "length",
  "valueOf",
  "call",
  Symbol.iterator,
  Symbol.toPrimitive,
  Symbol.hasInstance,
  Symbol.species,
  Symbol.isConcatSpreadable,
  Symbol.replace,
  Symbol.asyncIterator,
  Symbol.dispose,
  Symbol("own"),
  Symbol.for("own"),
];
const way = WAYS[process.argv[2]];
const all = Array.from(holders, ([o, name]) => ({
  o,
  name,
  parent: above(o),
  keys: [...new Set([...ownKeys(o), ...MORE, "stack", "_events"])].map(key => ({
    key,
    was: describe(o, key),
    isFree: name in open && typeof key === "string" && !(key in o),
  })),
}));
const { writeSync } = require("node:fs");
let out = way ? "" : WAYS.length + "\n";
for (let n = 0; way && n < all.length; n++) {
  const { o, name, parent, keys } = all[n];
  let changed = "";
  for (let k = 0; k < keys.length; k++) {
    const { key, was, isFree } = keys[k];
    try {
      way(o, key);
    } catch {}
    const now = describe(o, key);
    const isSame =
      was && now ? Object.is(was.value, now.value) && was.get === now.get && was.set === now.set : was === now;
    const isTamed = key === "constructor" && /^(function|async|generators|asyncGenerators)\^$/.test(name);
    if (!isSame && !isFree && !isTamed && !(name in open && key.description === "own")) changed += " " + String(key);
  }
  if (above(o) !== parent) changed += " [[Prototype]]";
  if (changed) out += name + ":" + changed + "\n";
}
writeSync(1, out);
