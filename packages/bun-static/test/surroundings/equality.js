// Pairs of random values that are alike, with a difference now and then.

import { isDeepStrictEqual } from "node:util";
import { checkpoint } from "../system/common.js";

const generator = seed => n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 12) % n;
let reads = 0;
class Point {
  method() {}
}
class Derived extends Point {}
class Secret {
  #hidden = 1;
}
const [symbol, shared, other] = [Symbol("key"), { shared: 1 }, generator(1)];
const PRIMITIVES = [
  0,
  -0,
  1,
  1.5,
  NaN,
  "",
  "a",
  "é",
  "日本",
  null,
  undefined,
  true,
  0n,
  2n ** 70n,
  symbol,
  shared,
  Point,
];
const KEYS = ["a", "b", "c", 0, 7, -1, symbol, "length", "then"];

function make(seed) {
  const own = generator(seed);
  const next = n => (other(40) ? own(n) : (own(n), other(n)));
  const pick = list => list[next(list.length)];
  const some = f => Array.from({ length: next(4) }, f);
  function primitive() {
    const x = pick(PRIMITIVES);
    return typeof x === "string" ? x.repeat(next(3) * 9) + next(2) : typeof x === "bigint" ? x * BigInt(next(3)) : x;
  }
  function filled(o, depth) {
    const entries = some(() => [next(5) ? pick(KEYS) : "key" + next(3), value(depth + 1)]);
    for (const [key, x] of other(5) ? entries : entries.reverse()) o[key] = x;
    const change = next(24);
    if (change === 0) delete o[pick(KEYS)];
    if (change === 1) o.self = o;
    if (change === 2) Object.defineProperty(o, "unlisted", { value: other(2) });
    if (change === 3) Object.defineProperty(o, "getter", { get: () => (reads++, 1), enumerable: true });
    return other(20) ? o : Object.freeze(o);
  }
  function value(depth) {
    const inner = () => value(depth + 1);
    switch (depth > 3 ? -1 : next(depth ? 18 : 10)) {
      case 0:
      case 1:
        return filled({}, depth);
      case 2:
        return filled({ __proto__: null }, depth);
      case 3:
        return filled(new (pick([Point, Derived, Secret]))(), depth);
      case 4:
        return some(inner);
      case 5:
        return Object.assign(Array(next(3)), { [pick([0, 3, "name"])]: inner() });
      case 6: {
        const map = new Map(some(() => [primitive(), inner()]));
        return (map.delete(primitive()), map);
      }
      case 7: {
        const items = Array.from({ length: next(3) * 9 }, primitive);
        const set = new Set(other(2) ? items : items.reverse());
        return (set.delete(primitive()), set);
      }
      case 8:
        return new Date(pick([0, 1e12, NaN]));
      case 9: {
        const bytes = pick([Buffer, Uint8Array]).from(some(() => next(2)));
        return other(2) ? bytes : bytes.subarray(0);
      }
    }
    return primitive();
  }
  return value(0);
}

for (let row = 0; row < 100; row++) {
  if (row === 50) checkpoint();
  let line = "";
  for (let n = 0; n < 50; n++) {
    const seed = Math.imul(50 * row + n, 0x9e3779b1);
    const [a, b] = [make(seed), make(seed)];
    reads = 0;
    const isSame = isDeepStrictEqual(a, b);
    line += (isSame && reads ? 4 : 0) + 2 * isSame + Bun.deepEquals(a, b);
  }
  console.log(line);
}
