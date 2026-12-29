// Each operation is the first to use an object that has been left alone, and has run on others of its kind before.
import assert from "node:assert";
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { format, inspect, isDeepStrictEqual, types } from "node:util";

const turn = () => new Promise(setImmediate);
const symbol = Symbol("own");
class Plain {
  constructor(a) {
    this.a = a;
    this.b = [a];
  }
  method() {
    return this.b;
  }
  get doubled() {
    return [this.a, this.a];
  }
  set doubled(value) {
    this.b = [value, this.b];
  }
}
class Derived extends Plain {
  c = { inner: this.a };
  method() {
    return [super.method(), super.doubled, this.c];
  }
}
class Secret {
  #hidden;
  constructor(a) {
    this.#hidden = { a };
    this.a = a;
  }
  #read() {
    return this.#hidden;
  }
  method() {
    return this.#read();
  }
  static has = o => #hidden in o;
  static read = o => o.#hidden;
  static write = o => (o.#hidden = [1]);
}
class Stamp extends function (o) {
  return o;
} {
  #stamp = [2];
  stamped = this.#stamp;
}
function Old(a) {
  this.a = a;
  this.b = { a };
}
Old.prototype.method = Plain.prototype.method;
const numbered = (count, a) => Object.fromEntries(Array.from({ length: count }, (_, n) => ["k" + n, n % 9 ? n : [a]]));

const KINDS = {
  literal: a => ({ a, b: { c: [a, { a }] } }),
  numbers: a => ({ a, b: [0, -0, 1, 255, 256, -1, -255, -256, 65536, 2 ** 24, 2 ** 32 - 1, 2 ** 32, 0.5, NaN, 1 / 0] }),
  mixed: a => ({ n: a.length, x: a.length / 7, a, b: { x: a.length / 3, n: 17, no: null, is: !a, un: undefined } }),
  grown(a) {
    const o = {};
    return ((o.a = a), (o.b = [a]), (o.c = {}), (o.d = 1), (o.e = 2), (o.f = 3), (o.g = [o.c]), o);
  },
  parsed: a => JSON.parse(JSON.stringify({ a, b: [{ a, c: "é" + a }, "あ" + a, []] })),
  spread: a => ({ ...KINDS.literal(a), d: [a] }),
  wide: a => ({ a, b: numbered(40, a), ...numbered(20, a) }),
  bare: a => Object.assign(Object.create(null), { a, b: [a] }),
  heir: a => Object.assign(Object.create({ a, method: Plain.prototype.method }), { b: [a] }),
  plain: a => new Plain(a),
  derived: a => new Derived(a),
  secret: a => new Secret(a),
  old: a => new Old(a),
  indexed: a => ({ 0: a, 1: [a], length: 2 }),
  symbols: a => ({ a, [symbol]: [a], b: [Symbol(a)], [Symbol.toStringTag]: a }),
  accessors: a => ({
    get a() {
      return a;
    },
    set a(value) {
      a = [value];
    },
    b: [a],
  }),
  protocols: a => ({
    toString: () => a,
    valueOf: () => a.length,
    toJSON: () => [a],
    method: () => (a += "!"),
    [Symbol.iterator]: () => [a].values(),
    [Symbol.hasInstance]: () => !!a,
    [Symbol.replace]: () => a,
  }),
  thenable: a => ({ then: resolve => resolve(a) }),
  iterator: a => ({ next: () => ({ done: (a += "!").length > 12, value: a }) }),
  step: a => ({ value: [a], done: false }),
  descriptor: a => ({ get: () => a, enumerable: true }),
  options: a => ({ cause: [a], raw: [a, a], message: a, name: a }),
  frozen: a => ({ a: Object.freeze({ a }), b: Object.freeze([a, { a }]) }),
  tables: a => ({ a: new Map([[a, { a }]]), b: new Set([{ a }, a, 1.5]), c: new Map(Object.entries(numbered(30, a))) }),
  lists: a => ({ a: [, a, , [a]], b: Array.from({ length: 70 }, (_, n) => n + a), c: /(\d)/.exec(a) }),
  long: a => ({ a, b: a.endsWith("10") && [Array.from({ length: 1500 }, (_, n) => [n]), new Set(Array(999).keys())] }),
  natives: a => ({ a: [new Date(a.length), BigInt(a.length) ** 30n, RegExp(a)], b: [Buffer.from(a), Object(a)] }),
  texts: a => ({
    a: [a.repeat(99).slice(5, 50), a.repeat(70) + a, ""],
    b: [a + "x", a + "x", (a + "あ").slice(0, -1)],
  }),
  functions: a => ({ a: Object.assign(() => a, { b: [a] }), method: Plain.prototype.method.bind({ b: [a] }) }),
  cycle(a) {
    const o = { a, b: { list: [] } };
    return (o.b.list.push(o, o.b, o.b.list), o);
  },
  emitter: a => new EventEmitter().on("a", log => log.push(a)).once("a", log => log.push([a])),
};
const name = process.argv.length > 9 ? "b" : "a";
// prettier-ignore
const USES = [
  o => o, o => o.a, o => o.b.c, o => o?.missing, o => o.length, o => o[0], o => o[1][0], o => o[name], o => o[name + ""], o => o[symbol],
  o => o.a = 1, o => o.b = [o.b], o => o.fresh = [1], o => o[name] = 2, o => o[1] = 3, o => o[7] = [], o => o.a += "x", o => o.n++, o => o.x /= 3, o => o.z ??= 4,
  o => o.doubled, o => o.doubled = 5, o => o.method(), o => o.method?.(1, 2, 3, 4, 5), o => o.method(...[1]), o => o[name](), o => new o.a(), o => o.constructor?.name,
  o => delete o.a, o => delete o[name], o => delete o.b, o => "a" in o, o => name in o, o => 1 in o, o => "method" in o,
  ({ a, b }) => [a, b], ({ a, ...rest }) => rest, ([first]) => first, o => ({ ...o }), o => ({ z: 1, ...o, a: 2 }), o => [...o], o => ({ [o]: 1 }),
  o => { const all = []; for (const key in o) all.push(key, o[key]); return all; },
  o => { const all = {}; for (const key in o) if (Object.prototype.hasOwnProperty.call(o, key)) all[key] = o[key]; return all; },
  o => { for (const item of o) return item; },
  o => { for (const item of { [Symbol.iterator]: () => o }) return item; },
  o => { for (const item of { [Symbol.iterator]: () => ({ next: () => o }) }) return item; },
  o => { const all = []; for (const [key, value] of Object.entries(o)) all.push(key, value); return all; },
  o => o instanceof Plain, o => o instanceof Old, o => o instanceof Object, o => o instanceof Error, o => 1 instanceof o, o => typeof o, o => !o, o => o == null,
  o => o + "", o => +o, o => o < 5, o => o == "x", o => String(o), o => [o, o].join(), o => "abc".replace(o, "x"), o => "abc".includes(o), o => String.raw(o, 1),
  o => Object.keys(o), o => Object.keys(o).length, o => Object.values(o), o => Object.entries(o), o => Object.assign({}, o), o => Object.assign(o, { a: 1, y: 2 }),
  o => Object.hasOwn(o, "b"), o => o.hasOwnProperty(name), o => o.propertyIsEnumerable("a"), o => Object.prototype.toString.call(o), o => o.toString(),
  o => Object.getOwnPropertyNames(o), o => Object.getOwnPropertySymbols(o), o => Object.getOwnPropertyDescriptor(o, "b"), o => Object.getOwnPropertyDescriptors(o).b,
  o => Object.defineProperty(o, "b", { enumerable: false }).b, o => Object.defineProperty(o, "y", { value: 1 }), o => Object.defineProperty({}, "a", o).a,
  o => Object.getPrototypeOf(o), o => o.__proto__, o => Object.setPrototypeOf(o, Plain.prototype), o => Object.create(o).b, o => ({ __proto__: o }).a, o => Object.setPrototypeOf([], o).b,
  o => Plain.prototype.isPrototypeOf(o), o => { function F() {} return F.prototype = o, new F().b; },
  o => Object.freeze(o), o => Object.seal(o), o => Object.preventExtensions(o), o => Object.isFrozen(o), o => Object.isExtensible(o), o => Object.fromEntries([o]),
  o => Reflect.get(o, "b"), o => Reflect.set(o, "b", 1), o => Reflect.has(o, "b"), o => Reflect.ownKeys(o), o => Reflect.deleteProperty(o, "b"),
  o => Reflect.get(Plain.prototype, "doubled", o), o => Reflect.set({}, "b", 1, o), o => Derived.prototype.method.call(o), o => Old.call(o, "again"),
  o => new Proxy(o, {}).b, o => new Proxy({}, o).b, o => Secret.has(o), o => Secret.read(o), o => Secret.write(o), o => new Stamp(o),
  o => Array.isArray(o), o => Array.from(o), o => [].concat(o), o => [o].flat(), o => [].slice.call(o), o => [].push.call(o, 1), o => [].indexOf.call(o, 1), o => Array.of.apply(null, o),
  o => [o, o].map(item => item.b), o => [o, o].sort((x, y) => (x.a === y.a ? 0 : 1)),
  o => JSON.stringify(o), o => JSON.stringify([o, { o }], null, 1), o => JSON.stringify(o, (_, value) => value),
  o => new Map([[o, 1]]).get(o), o => new WeakSet([o]).has(o), o => new WeakRef(o).deref(), o => new Set(o), o => Map.prototype.get.call(o, 1), o => o.c.get("k18"),
  o => new Error("x", o).cause, o => Error.prototype.toString.call(o), o => { try { throw o; } catch ({ b }) { return b; } },
  async o => await o, async o => o, o => Promise.resolve(o), o => new Promise(resolve => resolve(o)), o => Promise.all([o]),
  o => types.isPromise(o), o => types.isDate(o), o => format("%j", o),
  o => { const log = []; return o.emit("a", log), log; }, o => o.on("b", () => {}).listenerCount("a"), o => o.removeAllListeners("a").eventNames(),
];
// With the other kinds, these may start the engine, and then nothing sleeps.
const DATA = ["literal", "numbers", "mixed", "grown", "parsed", "spread", "wide", "cycle"];
const USES_OF_DATA = [
  o => structuredClone(o),
  (o, twin) => isDeepStrictEqual(o, twin),
  (o, twin) => Bun.deepEquals(o, twin),
  (o, twin) => assert.deepEqual([o], [twin]),
];

function describe(value, seen = new Map()) {
  if (Object(value) !== value) return inspect(value);
  if (seen.has(value)) return "#" + seen.get(value);
  seen.set(value, seen.size);
  if (value === EventEmitter || value === EventEmitter.prototype) return "library";
  if (value instanceof EventEmitter) return "emitter " + value.listenerCount("a");
  if (value instanceof Date || value instanceof RegExp) return inspect(value);
  if (value instanceof Map || value instanceof Set)
    return describe([...value, ...value.keys().map(key => value.has(key))], seen);
  const keys = [...Object.keys(value), ...(symbol in value ? [symbol] : [])];
  const own = keys.map(key => String(key) + ":" + describe(value[key], seen));
  return typeof value + (Secret.has(value) ? describe(Secret.read(value), seen) : "") + "{" + own + "}";
}
async function outcomeOf(use, { o, twin }) {
  try {
    const result = use(o, twin);
    return describe([result instanceof Promise ? await result : result, o]);
  } catch (error) {
    return error.name + describe(o);
  }
}
for (const [kind, make] of Object.entries(KINDS)) {
  const uses = DATA.includes(kind) ? [...USES, ...USES_OF_DATA] : USES;
  const pair = n => ({ o: make("text " + n), twin: make("text " + n) });
  for (const [n, use] of uses.entries()) for (let round = 0; round < 2; round++) await outcomeOf(use, pair(n));
  // The first only fall asleep, and the second are put away themselves.
  const [near, far] = [uses.map((_, n) => Object.values(pair(n))), uses.map((_, n) => ({ pair: pair(n) }))];
  for (let n = 0; n < 40; n++) await turn();
  for (const [n, use] of uses.entries()) {
    const [o, twin] = near[n];
    console.log(kind, n, await outcomeOf(use, { o, twin }), await outcomeOf(use, far[n].pair));
  }
}

// These are left alone in the middle of a function.
async function later(value) {
  for (let n = 0; n < 20; n++) await turn();
  return value;
}
const MAKERS = [
  async a => ({ a, ...(await later({ b: [a] })) }),
  async a => ({ a, ...(await later(numbered(300, a))) }),
  async a => ({ ...KINDS.literal(a), c: await later(a), d: 1 }),
  async a => ({ ...KINDS.literal(a), a: await later(1) }),
  async a => ({ ...KINDS.literal(a), ...((await later(a)) && { c: a, d: a }) }),
  async a => ({ a, [await later("b")]: a, 1: await later(a) }),
  async a => ({ a, __proto__: await later(Plain.prototype) }).doubled,
  async a => ({
    a,
    get [await later("b")]() {
      return super.toString();
    },
    c: await later(a),
    d() {},
  }),
  async a => {
    const { missing = await later(1), b, ...rest } = KINDS.grown(a);
    return [missing, b, rest];
  },
  async a => {
    const [o, all] = [KINDS.grown(a), []];
    for (const key in o) (await later(), all.push(key, o[key], Object.hasOwn(o, key)));
    for (const key of Object.keys(o)) (await later(), all.push(o[key]));
    for (const [key, value] of Object.entries(o)) (await later(), all.push(key, value));
    return all;
  },
  async a => {
    const all = [];
    for (const item of { [Symbol.iterator]: () => KINDS.iterator(a) }) all.push(await later(item));
    return all;
  },
  async a => {
    const o = new Derived(a);
    return ((o.a += await later("!")), [o.method(await later()), o.a]);
  },
  a => {
    const [outer, inner] = [new AsyncLocalStorage(), new AsyncLocalStorage()];
    const read = async () => [await later(a), outer.getStore(), await later(a), inner.getStore()];
    return outer.run({ a: [a] }, () => inner.run({ b: [a] }, read));
  },
  // The solver knows where these are.
  async a => {
    const list = Array.from({ length: 3 }, () => ({ proven: { inner: a + 1 }, other: [a] }));
    const grown = list.map(() => ({ first: [a] }));
    grown[1].second = a;
    await later();
    return [list.map(o => o.proven.inner + o.other[0]), grown.map(o => o.first[0])].join();
  },
];
for (let round = 0; round < 4; round++)
  console.log(describe(await Promise.all(MAKERS.map(make => make("text " + round)))));
