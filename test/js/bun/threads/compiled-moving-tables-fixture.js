// Maps and Sets that have an owner's tag, or whose Threads move between VMs. Prints the name of the case if it has passed. Argument: case.
import { heapStats } from "bun:jsc";

function same(actual, expected) {
  if (Object.is(actual, expected)) return;
  // Other Threads may be waiting for this one.
  console.error(new Error(`expected ${String(expected)}, got ${String(actual)}`));
  process.exit(1);
}

function numberOfStripedTables() {
  Bun.gc(true);
  return heapStats().objectTypeCounts.StripedTable ?? 0;
}

const count = 6;
const gate = { arrived: 0, round: 0 };
function meet() {
  const round = Atomics.load(gate, "round");
  if (Atomics.add(gate, "arrived", 1) % count === count - 1) {
    Atomics.add(gate, "round", 1);
    Atomics.notify(gate, "round");
  }
  while (Atomics.load(gate, "round") === round) Atomics.wait(gate, "round", round);
}

function onThreads(body) {
  for (const thread of Array.from({ length: count }, (_, index) => new Thread(body, index))) thread.join();
}

// These are compiled for shared tables, and are given confined ones too.
const common = new Map();
const bump = (map, key) => void map.set(key, (map.get(key) ?? 0) + 1);
const find = (map, key) => map.get(key) ?? 0;

function useOwnTables(atEnd) {
  const keys = Array.from({ length: 9000 }, (_, i) => "k" + i);
  // On a slow machine six writes that meet are enough to stripe the common table.
  const lock = new Lock();
  onThreads(index => {
    lock.hold(() => bump(common, "k" + find(common, "k" + index)));
    const map = new Map();
    for (const key of keys) map.set(key, 0);
    for (let round = 0; round < 4; round++) {
      for (const [, value] of map) if (value !== 3 * round) same(value, 3 * round);
      const before = map.get("k0");
      meet();
      for (let i = 0; i < 2 * keys.length; i++) bump(map, keys[i >> 1]);
      same(map.get("k0"), before + 2);
      for (const key of keys) if (map.has(key)) map.set(key, map.get(key) + 1);
      same(map.size, keys.length);
    }
    // Keys that only the runtime handles.
    const other = new Map();
    for (let round = 0; round < 40; round++) {
      meet();
      for (let i = 0; i < 2000; i++) find(other, BigInt(i) << 64n) + (i % 200 ? 0 : bump(other, 0n));
    }
    meet();
    if (!index) atEnd();
    meet();
    same(other.get(0n), 400);
    same([...map.keys()].join(), keys.join());
  });
}

const cases = {
  ownTablesKeepTheirEntries: () => useOwnTables(() => {}),
  ownTablesAreNotStriped: () => useOwnTables(() => same(numberOfStripedTables(), 0)),

  // Each Thread is at another place of the same table, which is replaced while they wait.
  iterationsGoOnAfterWaits() {
    const map = new Map(Array.from({ length: 700 }, (_, key) => [key, key + 1]));
    const set = new Set(map.keys());
    onThreads(index => {
      const own = new Map(Array.from({ length: 700 }, (_, key) => [key, key + 1]));
      const iterators = [set.values(), own.keys()];
      let expected = 0;
      for (const [key, value] of map) {
        same(key, expected++);
        same(value, key + 1);
        for (const iterator of iterators) same(iterator.next().value, key);
        own.delete(key);
        if (key === 699) break;
        if (key % 7 !== index) continue;
        if (key > 20) map.delete(key - 21), set.delete(key - 21);
        for (let i = 1; i < 40; i++) {
          const added = -i * count - index;
          map.set(added, 0).delete(added);
          set.add(added).delete(added);
        }
        meet();
      }
      same(expected, 700);
    });
  },

  // The owner grows a small table without the held bit, and steps neither lock nor take its tag off.
  ownerGrowsTableUnderSteps() {
    const keys = Array.from({ length: 60 }, (_, id) => ({ id, value: { id } }));
    const state = { map: new Map(), isDone: false };
    onThreads(index => {
      meet();
      for (let round = 0; !index && round < 20000; round++) {
        const map = new Map();
        for (let i = 0; i < keys.length; i++) {
          map.set(keys[i], keys[i].value);
          if (i === 3) for (const _ of map) state.map = map;
        }
      }
      while (index && !state.isDone) {
        let id = 0;
        for (const [key, value] of state.map) {
          same(key === keys[id] && value === key.value, true);
          if (++id === 4) break;
        }
      }
      state.isDone = true;
    });
  },

  substringsAreFoundUnderTags() {
    // The stubs leave 16-bit substrings to the runtime.
    const words = Array.from({ length: 50 }, (_, i) => `the price is €${i + 100}`);
    const text = words.join("");
    const published = [];
    onThreads(index => {
      for (let round = 0; round < 40; round++) {
        const [set, map] = (published[index] = [new Set(), new Map()]);
        for (const word of words.slice(25)) set.add(word), map.set(word, undefined);
        for (let i = 0; i < 200; i++) {
          if (i === 100) meet();
          const start = (i % 50) * words[0].length;
          same(set.has(text.slice(start, start + words[0].length)), i % 50 >= 25);
          same(map.has(text.slice(start, start + words[0].length)), i % 50 >= 25);
        }
        same(published[0][0].has("") || published[0][1].has(""), false);
      }
    });
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
