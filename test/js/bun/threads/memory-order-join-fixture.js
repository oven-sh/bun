// Each of two threads changes its own table and then looks in the other's. Prints for how many rows neither saw the change.
import { heapStats } from "bun:jsc";

const rows = 20_000;
const ids = Array.from({ length: rows }, (_, id) => id);
const names = ids.map(id => "row " + id);
const objects = ids.map(id => ({ id }));
// The row of each thread, and how many threads are ready, are on cache lines of their own.
const stride = 64;
const ready = 2 * stride;

function lostMatches(make, step) {
  const tables = [null, null];
  const counters = new Int32Array(new SharedArrayBuffer(3 * stride * Int32Array.BYTES_PER_ELEMENT));
  function side(me) {
    try {
      tables[me] = make();
    } finally {
      Atomics.add(counters, ready, 1);
    }
    while (Atomics.load(counters, ready) < 2);
    const [mine, other, missed] = [tables[me], tables[1 - me], new Uint8Array(rows)];
    const deadline = Date.now() + 500;
    for (let id = 0; id < rows && (id % 16 || Date.now() < deadline); id++) {
      // The wait is bounded, since the other thread may have no core.
      Atomics.store(counters, me * stride, id + 1);
      for (let spins = 0; spins < 2000 && Atomics.load(counters, (1 - me) * stride) <= id;) spins++;
      for (let delay = Math.random() * 16; delay > 0; delay--) Atomics.load(counters, ready);
      if (!step(mine, other, id, me)) missed[id] = 1;
    }
    return missed;
  }
  const [left, right] = [new Thread(side, 0), new Thread(side, 1)].map(thread => thread.join());
  // They have to outlive the count of striped tables.
  globalThis.lastTables = tables;
  return ids.filter(id => left[id] && right[id]).length;
}

const perRow = (make, step) => [
  () => ids.map(make),
  (mine, other, id) => {
    const hasSeen = step(mine[id], other[id]);
    // A lookup is only quick enough to pass the change if its table is in the cache.
    return other[(id + 1) % rows].has(2) || hasSeen;
  },
];

// One thread keeps to its first Map, and the other has a new one for each row.
function firstAgainstLater(mine, other, id, me) {
  const changed = mine[me ? id : 0];
  const searched = other[me ? 0 : id];
  changed.set(id, 1);
  const hasSeen = searched.has(id);
  return (!me && other[(id + 1) % rows].has(-1)) || hasSeen;
}

// Unlike a compiled has(), this finds that a table has never had an entry without a lock or a fence.
function sizeByIteration(table) {
  let count = 0;
  table.forEach(() => count++);
  return count;
}

// Spread arguments lead to the native has(). A Map that its maker has iterated stays its maker's when another thread does.
const keyOne = JSON.parse("[1]");
function emptyAndIterated() {
  const iterated = new Map();
  iterated.set(0, 0);
  if (sizeByIteration(iterated) !== 1) throw new Error("wrong size");
  return { empty: new Map(), iterated };
}
function hasAgainstForEach(mine, other, id, me) {
  const next = other[(id + 1) % rows];
  const changed = me ? mine[id].empty : mine[id].iterated;
  const searched = me ? other[id].iterated : other[id].empty;
  changed.set(1, 1);
  const hasSeen = me ? sizeByIteration(searched) > 1 : searched.has(...keyOne);
  return sizeByIteration(me ? next.iterated : next.empty) > 2 || hasSeen;
}

// No lookup is a tail call, which takes long enough to hide a missing fence.
// prettier-ignore
const cases = {
  "Map.set()": [() => new Map(), (mine, other, id) => (mine.set(id, 1), !!other.get(id))],
  "Map.set() of a string": [() => new Map(), (mine, other, id) => (mine.set(names[id], 1), !!other.has(names[id]))],
  "Map.set() of an old key": [() => new Map([[0, -1]]), (mine, other, id) => (mine.set(0, id), other.get(0) >= id)],
  "Map.getOrInsert()": [() => new Map(), (mine, other, id) => (mine.getOrInsert(id, 1), !!other.has(id))],
  "Map.delete()": [() => new Map(ids.entries()), (mine, other, id) => (mine.delete(id), !other.has(id))],
  "Set.add()": [() => new Set(), (mine, other, id) => (mine.add(id), !!other.has(id))],
  "Set.delete()": [() => new Set(ids.values()), (mine, other, id) => (mine.delete(id), !other.has(id))],
  "Set.clear()": perRow(() => new Set([1]), (mine, other) => (mine.clear(), !other.has(1))),
  "Set.clear() after add()": perRow(() => new Set().add(1), (mine, other) => (mine.clear(), !other.has(1))),
  "the first Map.set()": perRow(() => new Map(), (mine, other) => (mine.set(1, 1), !!other.get(1))),
  "the first Set.add()": perRow(() => new Set(), (mine, other) => (mine.add(1), !!other.has(1))),
  "the first Map.getOrInsert()": perRow(() => new Map(), (mine, other) => (mine.getOrInsert(1, 1), !!other.get(1))),
  "the first Map.set() against a later one": [() => ids.map(() => new Map()), firstAgainstLater],
  "the first Map.set() against forEach()": perRow(() => new Map(), (mine, other) => (mine.set(1, 1), sizeByIteration(other) > 0)),
  "the first Set.add() against forEach()": perRow(() => new Set(), (mine, other) => (mine.add(1), sizeByIteration(other) > 0)),
  "the first Map.getOrInsert() against forEach()": perRow(() => new Map(), (mine, other) => (mine.getOrInsert(1, 1), sizeByIteration(other) > 0)),
  "the first Map.getOrInsertComputed() against forEach()": perRow(() => new Map(), (mine, other) => (mine.getOrInsertComputed(1, Number), sizeByIteration(other) > 0)),
  "has() of an empty Map against forEach()": [() => ids.map(emptyAndIterated), hasAgainstForEach],
  "WeakMap.set()": [() => new WeakMap(), (mine, other, id) => (mine.set(objects[id], 1), !!other.get(objects[id]))],
  "WeakMap.set() of an old key": [() => new WeakMap([[ids, -1]]), (mine, other, id) => (mine.set(ids, id), other.get(ids) >= id)],
  "WeakSet.add()": [() => new WeakSet(), (mine, other, id) => (mine.add(objects[id]), !!other.has(objects[id]))],
  "WeakSet.delete()": [() => new WeakSet(objects), (mine, other, id) => (mine.delete(objects[id]), !other.has(objects[id]))],
};

const [name, stripes] = process.argv.slice(2);
let lost = 0;
for (let round = 0; round < 3; round++) {
  lost += lostMatches(...cases[name]);
  if (!stripes) continue;
  Bun.gc(true);
  const count = heapStats().objectTypeCounts.StripedTable ?? 0;
  if (stripes === "always" ? count < 2 : count) throw new Error(`${count} tables are striped`);
}
console.log(lost);
