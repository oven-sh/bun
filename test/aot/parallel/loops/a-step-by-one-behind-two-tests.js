// `if (a && x < y) i++` steps exactly where both tests hold, also beside NaN and at the ends of int32.
import assert from "node:assert";

function onIntegers(values, start) {
  let up = start | 0, down = start | 0, unless = 0, either = 0;
  for (let i = 0; i < values.length; i++) {
    const x = values[i] | 0, y = values[values.length - 1 - i] | 0;
    if (i & 1 && x < y) up = (up + 1) | 0;
    if (i & 2 && x >>> 0 >= y >>> 0) down--;
    if (i & 1 && !(x <= y)) unless++;
    if (i & 4 || x > y) either++;
  }
  return [up, down, unless, either];
}

function onDoubles(values) {
  let below = 0, notBelow = 0;
  for (let i = 0; i < values.length; i++) {
    const x = +values[i], y = +values[values.length - 1 - i];
    if (i & 1 && x < y) below++;
    if (i & 2 && !(x < y)) notBelow++;
  }
  return [below, notBelow];
}

const count = (values, holds) => [...values].filter((x, i) => holds(i, x, values.at(-1 - i))).length;
const ints = Int32Array.from({ length: 101 }, (_, i) => [0, -1, 2147483647, -2147483648, i, -i, 7][(i * i + (i >> 2)) % 7]);
for (const start of [0, 2147483647, -2147483648]) {
  assert.deepStrictEqual(onIntegers(ints, start), [
    (start + count(ints, (i, x, y) => i & 1 && x < y)) | 0,
    start - count(ints, (i, x, y) => i & 2 && x >>> 0 >= y >>> 0),
    count(ints, (i, x, y) => i & 1 && x > y),
    count(ints, (i, x, y) => i & 4 || x > y),
  ]);
}
const doubles = Float64Array.from(ints, (x, i) => (i % 9 ? x / 3 : NaN));
assert.deepStrictEqual(onDoubles(doubles), [count(doubles, (i, x, y) => i & 1 && x < y), count(doubles, (i, x, y) => i & 2 && !(x < y))]);
