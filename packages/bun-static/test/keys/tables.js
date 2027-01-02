// Maps and Sets around the size at which they get an index, with keys that look alike.

import { pick, random, report, respell, step } from "./random.js";

const OTHERS = [0, -0, 1, 1.5, NaN, null, undefined, true, {}, [], Symbol(), "", "a", "mentioned", "雪"];
const text = key => (typeof key === "symbol" ? "symbol" : `${typeof key} ${key}`);

for (let round = 0; round < 400; round++) {
  const length = pick([1, 2, 4, 8, 15, 16, 17, 31, 32, 33, 255, 256, 257, 600]);
  const [at, letter] = [random(length), pick(["a", "é", "鍵", "\0"])];
  // These differ in one character, or in one byte of it.
  const alike = [..."abcdefghiš"].map(c => letter.repeat(at) + c + letter.repeat(length - at - 1));
  const makers = [
    () => respell(pick(alike)),
    () => respell(pick(alike) + pick(["", "", letter])),
    () => respell(pick(OTHERS)),
    () => BigInt(random(3)) << BigInt(pick([0, 70])),
  ];
  const [map, set] = [new Map(), new Set()];
  for (let n = 0; n < 60; n++) {
    const key = pick(makers)();
    step("read", () => [map.has(key), map.get(key), set.has(key)]);
    const other = pick(makers)();
    if (random(3) === 0) step("add", () => [map.set(other, n).size, set.add(respell(other)).size]);
    else if (random(4) === 0) step("delete", () => [map.delete(other), set.delete(respell(other))]);
    else if (random(10) === 0) step("copy", () => [new Map(map).get(other), new Set(set).has(other)]);
    else if (random(60) === 0) (map.clear(), set.clear());
  }
  step("all", () => [[...map.keys()].map(text), [...map.values()], [...set].map(text)]);
}
report();
