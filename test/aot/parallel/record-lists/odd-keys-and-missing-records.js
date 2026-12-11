// Holes, keys that are no indexes, missing records and fields that hold undefined or null behave as in any array.
import assert from "node:assert";

function storeUnder(key) {
  const list = [{ a: 0, b: null }];
  list.push({ a: undefined, b: 1 });
  list[key] = { a: 2, b: 3 };
  const seen = [list.length, list[key].a, list[0].b, list[1].a, list[2] === undefined, list.at(-1).b, list.pop().b, list.length];
  list.length = 0;
  seen.push(list[key]?.b, list.pop() === undefined, list.push({ a: 4, b: 5 }));
  for (const { a } of list) seen.push(a);
  return seen;
}

for (const key of [-1, 0.5, 0 / 0, undefined, 4294967295]) assert.deepStrictEqual(storeUnder(key), [2, 2, null, undefined, true, 1, 1, 1, 3, true, 1, 4]);
for (const key of [5, 1000000, 4294967294]) assert.deepStrictEqual(storeUnder(key), [key + 1, 2, null, undefined, true, 3, 3, key, undefined, true, 1, 4]);
assert.deepStrictEqual(storeUnder(-0), [2, 2, 3, undefined, true, 1, 1, 1, undefined, true, 1, 4]);

function readAt(key) {
  const list = [];
  list.push(null, undefined, { a: null, b: undefined }, { a: 0, b: "" }, null);
  list.pop();
  const found = list[key];
  try {
    return [found.a, found.b, !found];
  } catch (error) {
    return [error.name, found === null, !found];
  }
}

assert.deepStrictEqual(readAt(0), ["TypeError", true, true]);
assert.deepStrictEqual(readAt(1), ["TypeError", false, true]);
assert.deepStrictEqual(readAt(2), [null, undefined, false]);
assert.deepStrictEqual(readAt(3), [0, "", false]);
assert.deepStrictEqual(readAt(4), ["TypeError", false, true]);

const pending = [{ depth: 0, path: "" }];
let paths = "";
for (const { depth, path } of pending) {
  paths += path + ",";
  if (depth < 2) pending.push({ depth: depth + 1, path: path + "l" }, { depth: depth + 1, path: path + "r" });
  else pending.pop();
}
assert.strictEqual(paths, ",l,r,ll,lr,");

function readInEveryTurn(count, key) {
  const list = [];
  for (let i = 0; i <= count; i++) list.push({ a: i, b: { x: i } });
  list.pop();
  list[0] = list[0];
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    if (key < list.length) sum += list[key].a + list[key].b.x;
    sum += list[key]?.a ?? 1;
  }
  const fourth = list[3];
  for (let i = 0; i < 100; i++) if (fourth !== undefined) sum += fourth.b.x + fourth.a;
  return sum;
}

const sums = [];
for (const count of [0, 5]) for (const key of [1, 2000000000]) sums.push(readInEveryTurn(count, key | 0));
assert.deepStrictEqual(sums, [100, 100, 900, 700]);
