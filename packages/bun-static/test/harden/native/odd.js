// What a shortcut has to refuse: receivers and arguments that look like the usual ones, but for one detail.

import * as data from "./data.js";
import { below, pick, times } from "./data.js";

const SYMBOL = Symbol();
class List extends Array {}
class Point {
  #hidden = 1;
  a = simple();
  b = this.#hidden;
}
const number = () =>
  below(3) ? below(5) : pick([-1, -0, 0.5, -1.5, NaN, Infinity, -Infinity, 70, 2 ** 31, 2 ** 32 + 1]);
const key = () => data.key().toWellFormed().replace("length", "size");
const string = () =>
  pick([
    key,
    key,
    () => data.text(pick([9, 400])).toWellFormed(),
    () => pick(["", "NFC", "NFD", "NFKC", "utf8", "/a", "a/b"]),
  ])();
const simple = () =>
  pick([number, number, string, string, () => pick([undefined, undefined, null, true, false, 1n])])();
const member = depth => (depth > 1 || below(4) ? simple() : value(undefined, depth + 1));
const members = depth => times(below(depth || below(9) ? 5 : 140), () => member(depth));
const pairs = depth => members(depth).map((x, n) => [n > 9 ? "k" + n : key(), x]);
const USUAL = {
  String: string,
  Number: number,
  Array: depth =>
    below(3) ? members(depth) : pairs(depth).map(pair => (below(9) ? pair : changed(pair.slice(below(2))))),
  Object: depth =>
    pick([
      () => Object.fromEntries(pairs(depth)),
      () => ({ a: member(depth), b: 1 }),
      () => new Point(),
      () => ({ value: member(depth), [pick(["enumerable", "writable"])]: simple() }),
    ])(),
  Map: depth => new Map(pairs(depth)),
  Set: depth => new Set(members(depth)),
  RegExp: () =>
    Object.assign(pick([/a/, /(a)|b/g, /\w/y, /(?<a>.)/g, /(?:)/gu, /(.)(.)?(.)?(.)?(.)?(.)?(.)?(.)?(.)?(.)?(.)?/g]), {
      lastIndex: number() + 0,
    }),
  Function: () =>
    pick([
      x => x,
      (x, n) => n,
      (...all) => all.length,
      function (x, y, z) {
        return [typeof this, x, y];
      },
      (x => [x]).bind(null),
    ]),
};
const RARE = [
  depth => List.from(members(depth)),
  // Bun adds some of its keys when they are first listed.
  depth =>
    (function () {
      return (Reflect.ownKeys(arguments), arguments);
    })(...members(depth)),
  depth => ({ length: 2, 0: member(depth) }),
  depth => pick([USUAL.Map, USUAL.Set, members])(depth)[pick(["keys", "values", "entries"])](),
  () => Object(simple()),
  () => /(a)(b)?/.exec("ca"),
];
const hide = (o, key, more) => (Reflect.defineProperty(o, key, { configurable: true, ...more }), o);
const keyIn = o => (below(4) && pick(Object.keys(o).filter(key => key !== "length"))) || pick(["a", "0", "extra"]);
const CHANGES = [
  ...[Object.freeze, Object.seal, Object.preventExtensions],
  o => (Reflect.deleteProperty(o, keyIn(o)), o),
  o => hide(o, keyIn(o), { value: simple(), enumerable: !below(2), writable: !below(2) }),
  (o, x = simple()) => hide(o, keyIn(o), { get: () => x, enumerable: true }),
  o => hide(o, pick([SYMBOL, Symbol.isConcatSpreadable]), { value: below(2), enumerable: true }),
  (o, x = members(1)) =>
    hide(o, pick(["toJSON", Symbol.iterator, Symbol.replace, Symbol.split, Symbol.match]), { value: () => x.values() }),
  o => (Reflect.setPrototypeOf(o, { __proto__: Object.getPrototypeOf(o), 1: "inherited", set b(x) {} }), o),
  o => (
    Array.isArray(o) && Reflect.defineProperty(o, "length", below(2) ? { writable: false } : { value: o.length + 2 }),
    o
  ),
  o =>
    typeof o === "function"
      ? below(2)
        ? hide(o, "name", { value: simple() })
        : hide(o, "length", { value: below(9) - 2 })
      : o,
];
const changed = o => pick(CHANGES)(o);
function value(kind, depth = 0) {
  const x = (kind && below(8) ? USUAL[kind] : below(6) ? pick([simple, ...Object.values(USUAL)]) : pick(RARE))(depth);
  // Its text would be its source.
  if (typeof x === "function") hide(x, "toString", { value: () => "f" });
  return Object(x) === x && below(2) ? changed(x) : x;
}
function described(x, depth = 0) {
  if (Object(x) !== x || x instanceof Error || ArrayBuffer.isView(x)) return x;
  if (depth > 2 || Object.hasOwn(x, "constructor") || Object.hasOwn(x, "next")) return typeof x;
  if (typeof x === "function") return [x.length, x.name];
  const inner = x instanceof Map || x instanceof Set ? [...x.entries()] : x.next && times(3, () => x.next());
  const own = Reflect.ownKeys(x).map(key => {
    const { value, enumerable, writable, configurable } = Object.getOwnPropertyDescriptor(x, key);
    return [key, described(value, depth + 1), enumerable + 2 * configurable + 4 * !!writable];
  });
  return [x instanceof List, Array.isArray(x), Object.isExtensible(x), own, described(inner, depth)];
}
/** Gives it values that mostly are of those kinds, and returns the result and what has become of them. */
export function call(kinds, f) {
  const given = kinds.map(kind => value(kind));
  let result;
  try {
    result = described(f(...given));
  } catch (error) {
    result = error;
  }
  return [result, given.map(x => described(x))];
}
