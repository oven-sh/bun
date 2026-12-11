// A loop pushes int32s onto a literal whose first element may be a fraction.
import assert from "node:assert";

function collect(first, view) {
  const list = [first / 2];
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < view.length; i++) if (view[i] & 1) list.push(view[i]);
  }
  return list;
}

for (const first of [1, 4, NaN, -0]) assert.deepStrictEqual(collect(first, new Int32Array([1, 2, -3])), [first / 2, 1, -3, 1, -3]);
