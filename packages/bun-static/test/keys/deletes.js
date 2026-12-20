// Objects of one kind that lose the same keys, often enough to share shapes with gaps.

import { inspect, isDeepStrictEqual } from "node:util";
import { pick, random, repeat, report, respell, step } from "./random.js";

const symbol = Symbol("symbol");
const late = `late${random(100)}`;
const KEYS = [..."abcdefghijkl", late, symbol, 1, "missing", null, true, undefined];
const record = n => ({ a: n, b: "b", c: [n], d: 4, e: 5, f: 6, g: 7, h: 8, i: 9, j: 10, k: 11, l: 12 });
class Instance {
  a = 1;
  #hidden = 2;
  b = 3;
  c = 4;
  get d() {
    return #hidden in this && this.#hidden;
  }
}
const withKeys = o => Object.assign(o, { a: 1, b: 2, c: 3 });
const makers = [
  record,
  record,
  () => ({ a: 1, b: 2, c: 3, d: 4 }),
  n => ({ ...record(n), [late]: n, [symbol]: n, null: 1, true: 2, undefined: 3 }),
  n => ({ 0: n, 1: n, a: n, b: n }),
  n => JSON.parse(JSON.stringify({ [late]: 1, ...record(n) })),
  n => Object.defineProperty(record(n), "b", { configurable: false }),
  n => Object.defineProperty(record(n), "c", { get: () => n }),
  n => Object.defineProperty(record(n), "a", { enumerable: false }),
  n => Object.preventExtensions(record(n)),
  n => Object.seal(record(n)),
  n => withKeys(Object.create(record(n))),
  () => new Instance(),
  () => withKeys(Object.create(null)),
  () => withKeys(new Map([[1, 2]])),
  () => withKeys(/pattern/),
  () => withKeys([1, 2]),
  () => withKeys(() => {}),
  n => new Proxy(record(n), {}),
  n => Object.assign(record(n), Object.fromEntries(Array.from({ length: 90 }, (_, at) => [at, at]))),
];
const views = [
  o => JSON.stringify(o),
  o => Object.keys(o),
  o => Object.entries(o),
  o => Reflect.ownKeys(o).map(String),
  o => Object.getOwnPropertySymbols(o).length,
  o => Object.prototype.toString.call(o),
  o => KEYS.map(key => [o[key], key in o, Object.hasOwn(o, key)]),
  o => inspect([{ ...o }, { z: 1, ...o, a: 2 }, Object.assign({}, o), Object.assign({ c: 1 }, o, o)]),
  ({ a, ...rest }) => inspect([a, rest]),
  o => inspect(Object.getOwnPropertyDescriptors(o)),
  o => o instanceof Map || JSON.stringify(structuredClone(o)),
  o => isDeepStrictEqual(o, { ...o }),
  o => Array.isArray(o) || Bun.deepMatch(o, { ...o }),
  ...["writable", "enumerable"].map(attribute => o => {
    for (const key of Object.keys(o)) Reflect.defineProperty(o, key, { [attribute]: key === "d" });
    return inspect(Object.getOwnPropertyDescriptors(o));
  }),
  o => Object.isFrozen(Object.freeze(o)) + JSON.stringify(o),
  o => Object.isSealed(Object.preventExtensions(o)),
  o => {
    let all = "";
    for (const key in o) all += key + o[key];
    return all;
  },
];

for (let round = 0; round < 150; round++) {
  const make = pick(makers);
  const changes = Array.from({ length: pick([1, 1, 2, 4, 16]) }, () => [pick(KEYS), !random(5)]);
  function changed() {
    const o = make(round);
    for (const [key, adds] of changes)
      if (adds) o[key] = round;
      else delete o[key === late && round & 1 ? respell(key) : key];
    return o;
  }
  for (const view of views) step("view", () => view(repeat(changed)));
  // Literals may share their slots.
  step("untouched", () => JSON.stringify(make(round)));
}

// The same changes of attributes, again and again.
for (let round = 0; round < 100; round++) {
  const [make, lost] = [pick(makers), pick(KEYS)];
  const changes = Array.from({ length: 3 }, () => [pick(KEYS), pick(["writable", "enumerable", "configurable"])]);
  step("attributes", () => {
    const o = repeat(() => {
      const o = make(round);
      if (round & 1) Reflect.deleteProperty(o, lost);
      for (const [key, attribute] of changes) Reflect.defineProperty(o, key, { [attribute]: false });
      return o;
    });
    return inspect(Object.getOwnPropertyDescriptors(o));
  });
}

// A gap is no internal slot.
for (const proto of [Object.getPrototypeOf([].values()), WeakMap.prototype])
  step("impostor", () => {
    const o = repeat(() => {
      const o = withKeys(Object.create(proto));
      return (delete o.a, o);
    });
    const same = Object.assign(Object.create(proto), { b: 2, c: 3 });
    return [JSON.stringify(structuredClone(o)), Bun.inspect(o) === Bun.inspect(same), Bun.deepEquals(o, same)];
  });

// Asking for an own key again and again leaves a memo, which has to hold for inherited ones too.
for (const proto of [[1, 2, 3], new Uint8Array(2), new String("text"), { length: 5, "-1": 6 }])
  for (const key of ["length", "-1", "at"])
    step("inherited", () => {
      const o = Object.assign(Object.create(proto), record(0));
      let count = 0;
      for (let n = 0; n < 600; n++) count += Object.hasOwn(o, key);
      return [count, typeof o[key], o.length, key in o];
    });

// Dictionaries that are used often enough to be watched.
const all = Array.from({ length: 30 }, (_, n) => ({ ...record(n), [late + n]: n }));
for (let round = 0; round < 300; round++) {
  const key = pick(KEYS);
  delete pick(all)[pick(KEYS)];
  step("watched", () => all.map(o => (o.a++, [o[key], key in o, o.a, (o.b = round), typeof o.toString])));
}

// A store through a proxy ends in a definition, which its handler may or may not see.
const log = [];
const spy = name => ({ [name]: (...args) => (log.push(name), Reflect[name](...args)) });
const curious = new Proxy({}, { get: (_, name) => void log.push(name), has: (_, name) => !log.push("has " + name) });
const handlers = [{}, spy("set"), spy("defineProperty"), spy("getOwnPropertyDescriptor"), curious];
for (const handler of [...handlers, ...handlers.map(handler => Object.create(handler))])
  for (const make of [...makers, () => Object.freeze({ a: 1 })])
    for (const key of ["a", "b", "c", late, symbol, 1, "lastIndex", "length"])
      step("proxy", () => {
        const target = make(0);
        const isStored = Reflect.set(new Proxy(target, handler), key, 1);
        return [isStored, log.splice(0), JSON.stringify(Object.getOwnPropertyDescriptor(target, key))];
      });
report();
