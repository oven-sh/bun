import { fresh, noisy, steps } from "../shortcuts/show.mjs";

export const symbol = Symbol("own");
/** The second call finds what the first has cached. */
export const twice = f => (f(), f());
export function dictionary(count, o = {}) {
  for (let n = 0; n < count; n++) o["k" + n] = n;
  return o;
}
export function emptied(count) {
  const o = dictionary(count);
  for (let n = 1; n < count - 1; n++) delete o["k" + n];
  return o;
}
class Point {
  #secret = 1;
  a = 1;
  b = this.#secret;
  get inherited() {
    return steps.push("inherited");
  }
  set last(x) {
    steps.push("last");
  }
}
export const SUBJECTS = [
  () => ({}),
  () => ({ a: 1, b: "two" }),
  () => ({ a: 1, [symbol]: 2 }),
  () => ({ 7: 1, a: 2, 0: 3 }),
  () => JSON.parse('{"__proto__": {}, "b": 1}'),
  () => Object.create(null),
  () => dictionary(3),
  () => dictionary(40, Object.create(null)),
  () => dictionary(70),
  () => (o => (delete o.k0, o))(dictionary(12)),
  () => Object.freeze({ a: 1 }),
  () => Object.preventExtensions({ a: 1 }),
  () => Object.defineProperty({ b: 1 }, "a", { value: 2 }),
  () => ({
    get a() {
      return steps.push("get");
    },
    set a(x) {
      steps.push("set");
    },
  }),
  () => new Point(),
  () => [1, , 3],
  () => Object.create({ a: 1 }),
  () => Object.create(Object.freeze({ a: 1 })),
  () => Object.assign([1], { a: 1 }),
  () => Object.create([1, 2, 3]),
  () => Object.create(Array.prototype),
  () => emptied(300),
  () => () => {},
  () => class {},
  () => /a/g,
  () => new Date(0),
  () => dictionary(70, new Date(0)),
  () => new Map(),
  () => new Number(1),
  () => new Proxy({ a: 1 }, {}),
  ...["ab", 1, true, null, undefined, symbol, 1n].map(x => () => x),
];
export const KEYS = [
  ...["a", "absent", "inherited", "length", "lastIndex", "prototype", "0", "7"].flatMap(key => [key, fresh(key)]),
  ...[fresh("k") + 2, fresh("k") + 99, 0, 1, 3, 1.5, -1, symbol, Symbol.iterator, null, 7n, noisy("key", "a")],
];
