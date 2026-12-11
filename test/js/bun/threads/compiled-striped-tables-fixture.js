// Maps and Sets that threads contend for. Prints the name of each case that has passed. Arguments: [case] [scale].
import { heapStats } from "bun:jsc";

const scale = Number(process.argv[3] ?? 1);

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function onThreads(count, body) {
  const start = { waiting: count };
  const run = index => {
    Atomics.sub(start, "waiting", 1);
    while (Atomics.load(start, "waiting"));
    try {
      return body(index);
    } catch (error) {
      // The others may be waiting for this one.
      console.error(error);
      process.exit(1);
    }
  };
  return Array.from({ length: count }, (_, index) => new Thread(run, index)).map(thread => thread.join());
}

function numberOfStripedTables() {
  Bun.gc(true);
  return heapStats().objectTypeCounts.StripedTable ?? 0;
}

// All stay alive, so that the count only falls when one is settled.
const tables = [];
function striped(table) {
  tables.push(table);
  table instanceof Map ? table.set(tables, 0) : table.add(tables);
  for (const before = numberOfStripedTables(); numberOfStripedTables() <= before;) {
    onThreads(3, () => {
      for (let i = 0; i < 20000; i++) table.delete(tables);
    });
  }
  table.delete(tables);
  return table;
}

const objects = Array.from({ length: 8192 }, (_, id) => (id & 8 ? { id } : Symbol(id)));
// Equal keys that are other cells or other words each time.
function keyOf(id, form) {
  switch (id & 7) {
    case 0:
      return form & 1 ? id : id ? Math.sqrt(id * id) : -0;
    case 1:
      return id === 1 ? NaN : id + 0.5;
    case 2:
      return form & 1 ? "a rather long key " + id : `(a rather long key ${id})`.slice(1, -1);
    case 3:
      return form & 1 ? "k" + id : `€k${id}`.slice(1);
    case 4:
      return "€" + id;
    case 5:
      return BigInt(id) << 64n;
    case 6:
      return objects[id];
    default:
      return id === 7 ? undefined : id === 15 ? null : -id;
  }
}

function randomFrom(x) {
  return () => ((x = Math.imul(x, 1103515245) + 12345), x >>> 8);
}

// Each thread has keys of its own, and a Map of its own that has to agree.
function followModels(map, meanwhile) {
  const models = onThreads(4, index => {
    const model = new Map();
    const random = randomFrom(index + 1);
    for (let i = 0; i < 40000 * scale; i++) {
      const id = index * 2048 + ((random() >> 4) & 2047);
      const key = keyOf(id, i);
      const choice = random() >> 21;
      if (choice < 3) {
        map.set(key, { id, i });
        model.set(id, i);
      } else if (choice < 5) same(map.delete(key), model.delete(id));
      else if (choice < 6) same(map.has(key), model.has(id));
      else same(map.get(key)?.i, model.get(id));
      if (i % 2000 === index) meanwhile();
    }
    return model;
  });
  same(
    map.size,
    models.reduce((sum, model) => sum + model.size, 0),
  );
  for (const [key, { id }] of map) same(key, keyOf(id, 1));
  models.forEach((model, index) => {
    const own = [...map.values()].filter(({ id }) => id >> 11 === index);
    same(own.map(({ id, i }) => [id, i]).join(), [...model].join());
  });
}

const cases = {
  keysOfEveryKind() {
    followModels(striped(new Map()), () => {});
  },

  settledAgainAndAgain() {
    const map = striped(new Map());
    followModels(map, () => map.keys().next());
  },

  overwritesSurviveSplitsAndSettling() {
    for (let round = 0; round < 4 * scale; round++) {
      const map = striped(new Map());
      const growing = { threads: 2 };
      onThreads(4, index => {
        if (index < 2) {
          for (let i = 0; i < 20000; i++) {
            map.set(i * 2 + index, i);
            if (round & 1 && i % 2000 === 0) map.keys().next();
          }
          return Atomics.sub(growing, "threads", 1);
        }
        for (let turn = 0; Atomics.load(growing, "threads"); turn++) {
          for (let key = -index; key > -64; key -= 2) {
            same(map.get(key), turn ? turn - 1 : undefined);
            map.set(key, turn);
          }
        }
      });
      for (let key = 0; key < 40000; key++) same(map.get(key), key >> 1);
    }
  },

  slotsAreReused() {
    const map = striped(new Map());
    onThreads(4, index => {
      const random = randomFrom(index + 1);
      for (let i = 0; i < 400000 * scale; i++) {
        const key = random() >> 18;
        if (index < 2) map.set(key, key + 64 * (i & 255)).delete(key);
        else if (index === 2 && map.has(key)) map.set(key, key);
        else same((map.get(key) ?? key) & 63, key);
      }
    });
  },

  oneThreadWinsEachKey() {
    const map = striped(new Map());
    const count = 20000 * scale;
    const total = body =>
      onThreads(4, index => {
        let wins = 0;
        for (let key = 0; key < count; key++) if (body(key, index)) wins++;
        return wins;
      }).reduce((a, b) => a + b);
    same(
      total((key, index) => map.getOrInsert(key, index) === index),
      count,
    );
    same(map.size, count);
    same(
      total(key => map.delete(key)),
      count,
    );
    same(map.size, 0);
  },

  // A key is added only by a thread that has seen the one before it.
  orderFollowsWhatThreadsHaveSeen() {
    const set = striped(new Set([0]));
    const count = 50000 * scale;
    onThreads(4, () => {
      for (let key = 1; key < count; key++) if (!set.has(key)) set.add(key);
    });
    let expected = 0;
    for (const key of set) same(key, expected++);
    same(expected, count);
  },

  sizeIsOfOneMoment() {
    for (let round = 0; round < 3 * scale; round++) {
      const set = striped(new Set(Array.from({ length: 5000 }, (_, i) => i)));
      const state = { isDone: false, key: 0 };
      onThreads(2, counts => {
        for (; !counts && !state.isDone; state.key++) set.add(state.key + 5000).delete(state.key);
        for (let i = 0; counts && i < 80; i++) {
          for (const { key } = state; i % 20 === 0 && key === state.key;);
          same(set.size >> 1, 2500);
        }
        state.isDone = true;
      });
    }
  },

  iterationsGoOn() {
    const change = map => {
      for (const key of [0, 2, 5, 6]) map.delete(key);
      map.set(7, "new").set(10, 10).set(2, "back");
    };
    const loops = [
      (map, visit) => map.forEach((value, key) => visit(key, value)),
      (map, visit) => {
        for (const [key, value] of map) visit(key, value);
      },
      (map, visit) => map.entries().forEach(entry => visit(...entry)),
    ];
    for (const loop of loops) {
      const map = new Map(Array.from({ length: 10 }, (_, i) => [i, i]));
      const seen = [];
      map.delete(1);
      loop(map, (key, value) => {
        seen.push(value);
        if (key === 3) change(striped(map));
        if (key === 8) striped(map).delete(4);
      });
      same(seen.join(), "0,2,3,4,new,8,9,10,back");
    }
  },

  everyOtherUseSeesTheEntries() {
    const setLike = set => ({ size: 9, has: key => (key === 1 && striped(set), key !== 2), keys() {} });
    const uses = [
      [set => [...set], "1,2,3"],
      [set => Array.from(set), "1,2,3"],
      [set => Math.max(...set), "3"],
      [([a, , c]) => [a, c], "1,3"],
      [set => [...new Set(set)], "1,2,3"],
      [set => [...structuredClone(set)], "1,2,3"],
      [set => [...new Set([4]).union(set)], "4,1,2,3"],
      [set => [...set.intersection(setLike(set))], "1,3"],
      [set => set.isSupersetOf(new Set([3])), "true"],
      [set => Bun.deepEquals(set, new Set([1, 2, 3])), "true"],
      [set => Bun.inspect(set).replace(/\s/g, ""), "Set(3){1,2,3,}"],
      [set => (set.clear(), [set.size, set.has(1)]), "0,false"],
    ];
    for (const [use, expected] of uses) same(String(use(striped(new Set([1, 2])).add(3))), expected);
    const map = new Map([["a", 1]]);
    same(
      map.getOrInsertComputed("b", () => (striped(map).set("b", 0).set("c", 3), 2)),
      2,
    );
    same(JSON.stringify(Object.fromEntries(map)), '{"a":1,"b":2,"c":3}');
    same([...new Map(striped(map))].join(), "a,1,b,2,c,3");
  },

  oldSegmentsKeepNewEntries() {
    const map = striped(new Map());
    const count = 3000;
    for (let round = 0; round < 3 * scale; round++) {
      onThreads(2, index => {
        for (let i = index; i < count; i += 2)
          round % 3 === 2 ? map.set(`key ${i} ${round}`, i) : map.set(i, [round, i]);
        const garbage = [];
        for (let i = 0; i < 700000; i++) garbage[i & 63] = [`key ${i}`, -1];
        return garbage;
      });
      for (let i = 0; i < count; i++)
        round % 3 === 2 ? same(map.get(`key ${i} ${round}`), i) : same(map.get(i).join(), `${round},${i}`);
      Bun.gc(true);
    }
  },

  deletedEntriesAreCollected() {
    const map = new Map(Array.from({ length: 2000 }, (_, i) => [i, new WeakSet()]));
    striped(map);
    for (let i = 0; i < 2000; i++) i & 1 ? map.delete(i) : map.set(i, 0);
    Bun.gc(true);
    same((heapStats().objectTypeCounts.WeakSet ?? 0) < 100, true);
  },

  // Multiples of a Fibonacci number are neighbors after the multiplication.
  keysThatDoNotSpread() {
    const map = striped(new Map());
    onThreads(3, index => {
      for (let i = index; i < 1500; i += 3) map.set(i * 1346269, i);
    });
    for (let i = 0; i < 1500; i++) same(map.get(i * 1346269), i);
    same([...map].length, 1500);
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
