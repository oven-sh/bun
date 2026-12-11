// A binary heap of records sorts int32s, wider integers, fractions and texts.
import assert from "node:assert";

function sortWhole(count, scale) {
  const heap = [];
  for (let id = 0; id < count; id++) {
    const entry = { id, key: (((id * 7919) % 1009) - 500) * scale };
    let i = heap.push(entry) - 1;
    for (; i > 0 && heap[(i - 1) >> 1].key > entry.key; i = (i - 1) >> 1) heap[i] = heap[(i - 1) >> 1];
    heap[i] = entry;
  }
  const keys = [];
  while (heap.length) {
    assert.strictEqual(heap[0].key, (((heap[0].id * 7919) % 1009) - 500) * scale);
    keys.push(heap[0].key);
    const last = heap.pop();
    if (!heap.length) break;
    let i = 0;
    for (let child; (child = 2 * i + 1) < heap.length; i = child) {
      if (child + 1 < heap.length && heap[child + 1].key < heap[child].key) child++;
      if (heap[child].key >= last.key) break;
      heap[i] = heap[child];
    }
    heap[i] = last;
  }
  return keys;
}

function sortBySwaps(values) {
  const list = [];
  for (const key of values) {
    for (let i = list.push({ key, place: list.length }) - 1; list[i - 1]?.key > key; i--) [list[i - 1], list[i]] = [list[i], list[i - 1]];
  }
  const keys = [];
  for (const { place } of list) keys.push(values[place]);
  list.length = 0;
  return keys;
}

for (const count of [0, 1, 2, 5, 300]) {
  for (const scale of [1, -1, 5000000]) {
    const keys = Array.from({ length: count }, (_, id) => (((id * 7919) % 1009) - 500) * scale);
    const sorted = keys.toSorted((a, b) => a - b);
    assert.deepStrictEqual(sortWhole(count, scale), sorted);
    assert.deepStrictEqual(sortBySwaps(keys.map(key => key / 8)), sorted.map(key => key / 8));
    assert.deepStrictEqual(sortBySwaps(keys.map(String)), keys.map(String).sort());
  }
}
