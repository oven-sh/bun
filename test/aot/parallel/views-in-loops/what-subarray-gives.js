// What `subarray` gives is expected to be of the class of its receiver, and may be anything.
import assert from "node:assert";

function sumBehind(start, change) {
  const ints = new Int32Array([1, -2, 3, -4]);
  Reflect.apply(change, null, [ints]);
  const rest = ints.subarray(start);
  let sum = 0;
  for (let i = 0; i < 3; i++) sum += rest[i];
  return sum;
}

assert.strictEqual(sumBehind(1, () => {}), -3);
assert.strictEqual(sumBehind(2, () => {}), NaN);
assert.strictEqual(sumBehind(1, ints => Object.defineProperty(ints, "subarray", { value: () => "abc" })), "0abc");
assert.strictEqual(sumBehind(1, ints => Object.defineProperty(ints, "constructor", { value: Uint32Array })), 2 ** 33 - 3);
