import { check } from "../src/show";
import { Bytes, sortWith, readKey, writeKey, callMethod, argumentsOf, mapValues } from "fake-shapes";
import { list, reduceNumbers, sumField, total, Vec2 } from "fake-typed";
import { Packet, makeUser } from "../src/models";
const F = "17";
check(F, "the shared list", () => {
  list.push(4);
  const n = list.length;
  list.length = 3;
  return [
    n,
    list,
    reduceNumbers(list, (a, b) => a + b, 0),
    readKey(list, "length"),
    readKey(list, 1),
    Array.isArray(list),
  ];
});
check(F, "kinds of storage", () => {
  const ints = [1, 2, 3],
    doubles = [1.5, 2.5],
    mixed = [1, "a", null],
    holes = [1, , 3],
    big: number[] = [];
  big[1000] = 1;
  return [
    reduceNumbers(ints, (a, b) => a + b, 0),
    reduceNumbers(doubles, (a, b) => a + b, 0),
    reduceNumbers(holes as number[], (a, b) => a + (b ?? 100), 0),
    readKey(holes, 1),
    readKey(mixed, 1),
    writeKey(ints, 5, 9),
    ints.length,
    writeKey(doubles, 0, "s"),
    readKey(big, 1000),
    big.length,
    callMethod(big, "indexOf", 1),
  ];
});
check(F, "array-likes", () => [
  Array.prototype.map.call({ length: 2, 0: "a", 1: "b" }, x => x + x),
  Array.from(argumentsOf(1, 2)),
  Array.prototype.slice.call("abc"),
  reduceNumbers(new Float64Array([1.5, 2.5]) as unknown as number[], (a, b) => a + b, 0),
  reduceNumbers(new Packet([1, 2]) as unknown as number[], (a, b) => a + b, 0),
  sumField(Array.from({ length: 3 }, (_, n) => ({ n }))),
]);
check(F, "bytes", () => {
  const p = new Packet(4);
  p.set([1, 2, 3, 300]);
  const view = new DataView(p.buffer);
  const b = Buffer.from(p.buffer, 1, 2);
  return [
    p,
    p.hex(),
    view.getUint16(0),
    view.getUint16(0, true),
    b,
    b.toString("hex"),
    new Bytes(b).hex(),
    readKey(p, 3),
    readKey(p, 4),
    writeKey(p, 0, 257)[0],
    p.at(-1),
    Bytes.BYTES_PER_ELEMENT,
    Buffer.isBuffer(b),
    Buffer.isBuffer(p),
    new TextDecoder().decode(new Packet([104, 105])),
  ];
});
check(F, "methods with foreign callbacks and results", () => [
  [3, 1, 2].toSorted(),
  sortWith([new Vec2(2, 0), new Vec2(1, 0)], (a, b) => a.x - b.x).map(String),
  [new Vec2(1, 1), new Vec2(2, 2)].reduce((a, b) => a.add(b)).parts(),
  total([1, 2, 3].map(n => new Vec2(n, -n))).parts(),
  [[1, [2, [3]]]].flat(Infinity),
  [1, 2, 3].with(1, 9),
  [1, 2, 3, 4].findLast(n => n % 2 === 1),
  Array.from(new Set([makeUser(1).name, makeUser(1).name])),
  [..."ab"].entries().toArray(),
  mapValues({ a: [1, 2] }, v => v.length),
]);
check(F, "frozen and sealed arrays", () => {
  "use strict";
  const f = Object.freeze([1, 2]);
  try {
    callMethod(f, "push", 3);
    return "no throw";
  } catch (e) {
    return [(e as Error).name, f];
  }
});
check(F, "length edge cases", () => {
  const a = [1, 2, 3];
  const out: unknown[] = [];
  try {
    writeKey(a, "length", -1);
  } catch (e) {
    out.push((e as Error).name);
  }
  writeKey(a, "length", 1);
  out.push(a);
  writeKey(a, "2", 7);
  out.push(a, a.length);
  return out;
});
