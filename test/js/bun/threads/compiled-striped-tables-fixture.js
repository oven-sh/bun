// Maps and Sets that threads contend for. Prints the name of each case that has passed. Arguments: [case] [scale].
// All but the first four are for BUN_JSC_contendedWritesToStripeMap=1 and BUN_JSC_pauseFactorAfterSettlingMap=0.
import { edenGC, heapStats, releaseWeakRefs } from "bun:jsc";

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

// With contendedWritesToStripeMap=1, any deletion that reaches the runtime does it.
function striped(table) {
  table instanceof Map ? table.set(-1n, 0) : table.add(-1n);
  table.delete(-1n);
  return table;
}

// A table that has a string at that moment keeps the characters of short keys beside them.
function stripedWithTexts() {
  const map = striped(new Map([["first", 0]]));
  map.delete("first");
  return map;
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
  contentionStripes() {
    const map = new Map();
    const before = numberOfStripedTables();
    while (numberOfStripedTables() === before) {
      onThreads(3, index => {
        for (let i = 0; i < 20000; i++) map.set(i, index);
      });
    }
    same([...map].length, 20000);
  },

  soughtStringsStripeAtNextWrite() {
    const keys = Array.from({ length: 10000 }, (_, i) => "k" + i);
    const map = new Map(keys.map((key, i) => [key, i]));
    const before = numberOfStripedTables();
    onThreads(1, () => {
      for (let round = 0; round < 8; round++) keys.forEach((key, i) => same(map.get(key), i));
      same(numberOfStripedTables(), before);
      for (let round = 0; round < 8; round++) for (const key of keys) map.set(key, map.get(key) + 1);
    });
    same(numberOfStripedTables() > before, true);
    same([...map].join(), keys.map((key, i) => [key, i + 8]).join());
  },

  // Steps take no lock, while the table under them loses entries and is replaced.
  iterationsBesideWriter() {
    for (const window of [5, 40, 600]) {
      const map = new Map([[0, 1]]);
      const state = { isDone: false };
      onThreads(3, reads => {
        for (let key = 1; !reads && key < 100000 * scale; key++) {
          map.set(key, key + 1);
          if (key > window) map.delete(key - window);
        }
        while (reads && !state.isDone) {
          let last = -1;
          for (const [key, value] of map) {
            same(value, key + 1);
            same(last < 0 ? key === 0 : key > last, true);
            last = key;
          }
        }
        state.isDone = true;
      });
    }
  },

  // The writer works on the few entries that the readers are at.
  iterationsBesideDeletions() {
    for (const threads of [3, 8]) {
      const state = { map: new Map(), isDone: false };
      onThreads(threads, reads => {
        for (let round = 0; !reads && round < 40000 * scale; round++) {
          const map = new Map();
          for (let key = 0; key < 12; key++) map.set(key, key + 1);
          map.keys().next();
          state.map = map;
          if (round & 1) for (let key = 12; key < 24; key++) map.set(key, key + 1);
          else for (let key = 12; key--;) map.delete(key);
        }
        while (reads && !state.isDone) {
          for (const [key, value] of state.map) same(value, key + 1);
        }
        state.isDone = true;
      });
    }
  },

  // No other thread has these, so their code takes no lock.
  codeForOneThreadSeesTheEntries() {
    const map = new Map();
    const set = new Set();
    const before = numberOfStripedTables();
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < 100; i++) {
        map.set(i, (map.get(i) ?? 0) + 1).set("k" + i, round);
        set.add(i);
        map.delete(-1n);
        set.delete(-1n);
      }
      same(numberOfStripedTables() > before, true);
      let sum = 0;
      for (let i = 0; i < 100; i++) if (set.has(i)) sum += map.get(i) + map.get("k" + i) + map.size + set.size;
      same(sum, 100 * (2 * round + 301));
      for (const [, value] of map) sum -= value;
      same(sum, 30000);
      if (round & 1) set.clear();
      same([...set].length, round & 1 ? 0 : 100);
    }
  },

  keysOfEveryKind() {
    followModels(striped(new Map()), () => {});
    followModels(stripedWithTexts(), () => {});
  },

  // Every length at every place in a page, in both widths. Many differ only in a last character that is zero.
  shortStrings() {
    const random = randomFrom(1);
    const narrow = String.fromCharCode(...Array.from({ length: 4200 }, () => [0, 0, 0xac, 97][random() >> 22]));
    const texts = [narrow, narrow + "\u20ac", narrow.replaceAll("\xac", "\u20ac")];
    const map = stripedWithTexts();
    const model = Object.create(null);
    const forEachKey = visit => {
      for (const text of texts) {
        for (let start = 0; start < 4150; start++) {
          for (let length = 0; length < 18; length++) visit(() => text.slice(start, start + length), start);
        }
      }
    };
    onThreads(1, () => forEachKey((key, start) => same(map.getOrInsert(key(), start), (model[key()] ??= start))));
    forEachKey(key => same(map.get(key()), model[key()]));
    same([...map.keys()].join(), Object.keys(model).join());
    forEachKey(key => same(map.get(key()), model[key()]));
  },

  settledAgainAndAgain() {
    const map = striped(new Map());
    followModels(map, () => map.keys().next());
  },

  // Large enough for helper threads, with columns of each width, and with and without room for the stamps in the index.
  largeTablesAreSettledInOrder() {
    const text = i => "k" + i;
    const number = i => Math.imul(i, i) + i * 2 ** 32;
    const flag = i => i % 3 === 0;
    for (const [count, keyAt, valueAt] of [
      [180000, number, number],
      [130000, text, flag],
      [100000, text, number],
      [100000, number, flag],
    ]) {
      const map = new Map(Array.from({ length: 30000 }, (_, i) => [keyAt(i), valueAt(i)]));
      const iterator = map.keys();
      for (let i = 0; i < 20000; i++) iterator.next();
      onThreads(1, () => {
        striped(map);
        for (let i = 30000; i < count; i++) map.set(keyAt(i), valueAt(i));
        for (let i = 0; i < count; i += 7) map.delete(keyAt(i));
      });
      for (let i = 20000; i < count; i++) if (i % 7) same(iterator.next().value, keyAt(i));
      same(iterator.next().done, true);
      Bun.gc(true);
      for (let i = 0; i < count; i++) same(map.get(keyAt(i)), i % 7 ? valueAt(i) : undefined);
    }
  },

  overwritesSurviveSplitsAndSettling() {
    for (let round = 0; round < 12 * scale; round++) {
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
    const map = stripedWithTexts();
    const keys = Array.from({ length: 64 }, (_, id) => (id & 1 ? id : "k" + id));
    onThreads(4, index => {
      const random = randomFrom(index + 1);
      for (let i = 0; i < 400000 * scale; i++) {
        const id = random() >> 18;
        const key = keys[id];
        if (index < 2) map.set(key, id + 64 * (i & 255)).delete(key);
        else if (index === 2 && map.has(key)) map.set(key, id);
        else same((map.get(key) ?? id) & 63, id);
      }
    });
  },

  slotIsReusedDuringComparison() {
    const map = striped(new Map());
    const [stored, asked] = [1, 2].map(() => Buffer.alloc(1 << 15, "k").toString());
    const state = { isDone: false };
    onThreads(2, reads => {
      for (let i = 0; !reads && i < 10000 * scale; i++) {
        map.set(stored, "long").delete(stored);
        for (let key = 0; key < 64; key++) map.set(key, "short");
        for (let key = 0; key < 64; key++) map.delete(key);
      }
      while (reads && !state.isDone) same(map.get(asked) ?? "long", "long");
      state.isDone = true;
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

  // The readers pause now and then, so that the writer stops keeping the size.
  sizeAgreesWithLookups() {
    // Where the compiler does not know that it is a Set, a read of the size settles it.
    const set = new Set([-2]);
    striped(set);
    const count = 20000 * scale;
    for (const adds of [true, false]) {
      onThreads(3, reads => {
        for (let key = 0; !reads && key < count; key++) adds ? set.add(key) : set.delete(key);
        const numberDone = () => (adds ? set.size - 1 : count + 1 - set.size);
        for (let i = 0, done = 0; reads && done < count; i++) {
          done = numberDone();
          if (done) same(set.has(done - 1), adds);
          if (done < count && set.has(done) === adds) same(numberDone() > done, true);
          if (i % 500 === 499) while (set.has(Math.min(done + 4000, count - 1)) !== adds);
        }
      });
    }
  },

  sizeLeavesStripes() {
    const set = new Set();
    const before = numberOfStripedTables();
    onThreads(1, () => {
      striped(set);
      for (let i = 1; i < 200; i++) (set.add(i), same(set.size, i));
    });
    for (let i = 0; i < 100; i++) onThreads(1, () => same(set.size, 199));
    same(numberOfStripedTables(), before + 1);
    same(set.has(1), true);
  },

  copiesAreSmall() {
    const [set, map] = onThreads(1, () => [new Set([1, "b", objects[8]]), new Map([["a", 1]])])[0].map(striped);
    const sizeOfHeap = () => (Bun.gc(true), heapStats().heapSize);
    const before = sizeOfHeap();
    const copies = Array.from({ length: 1000 }, () => [new Set(set), new Map(map)]);
    same(sizeOfHeap() - before < 4e6, true);
    const [copyOfSet, copyOfMap] = copies[999];
    for (let i = 2; i < 100; i++) copyOfMap.set(i, copyOfSet.add(i).size);
    same(
      [copyOfSet.has("b"), copyOfSet.has(objects[8]), copyOfMap.get("a"), copyOfMap.get(99), set.size].join(),
      "true,true,1,101,3",
    );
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

  stripedInsideOfCallback() {
    const map = new Map([[1, 1]]);
    const set = new Set([1, 2, 3]);
    onThreads(1, () => {
      same(
        map.getOrInsertComputed(2, () => striped(map).set(3, 3).size),
        2,
      );
      same([...map].join(" "), "1,1 3,3 2,2");
      for (const size of [1, 9]) {
        const other = {
          get size() {
            return (striped(set), size);
          },
          has: key => (striped(set), key === 2 || key === 4),
          *keys() {
            for (const key of [2, 4]) yield (striped(set), key);
          },
        };
        const results = [
          set.union(other),
          set.intersection(other),
          set.difference(other),
          set.symmetricDifference(other),
        ];
        same(results.map(result => [...result]).join(" "), "1,2,3,4 2 1,3 1,3,4");
        same([set.isSubsetOf(other), set.isSupersetOf(other), set.isDisjointFrom(other)].join(), "false,false,false");
      }
    });
  },

  oldSegmentsKeepNewKeys() {
    const set = striped(new Set());
    onThreads(1, () => set.size);
    Bun.gc(true);
    const references = Array.from({ length: 30 }, () => {
      const key = {};
      set.add(key);
      return new WeakRef(key);
    });
    releaseWeakRefs();
    edenGC();
    for (const reference of references) same(set.has(reference.deref()), true);
  },

  oldSegmentsKeepNewEntries() {
    const map = striped(new Map());
    // New values, other values, new keys, and then so many keys that segments are split.
    const rounds = [
      [100, i => i, i => [i]],
      [100, i => i, i => [-i]],
      [100, i => BigInt(i) << 64n, i => i],
      [3000, i => -i, i => i],
    ];
    for (const [count, keyAt, valueAt] of rounds) {
      Bun.gc(true);
      onThreads(1, () => {
        for (let i = 0; i < count; i++) map.set(keyAt(i), valueAt(i));
        edenGC();
        const other = striped(new Map());
        for (let i = 0; i < 20000; i++) other.set(BigInt(-i) << 64n, [0.5]);
      });
      for (let i = 0; i < count; i++) same(String(map.get(keyAt(i))), String(valueAt(i)));
    }
  },

  segmentsOfNumbersKeepNewValues() {
    const map = striped(new Map(Array.from({ length: 100 }, (_, i) => [i, i])));
    onThreads(1, () => map.size);
    const references = Array.from({ length: 100 }, (_, i) => new WeakRef(map.set(i, {}).get(i)));
    releaseWeakRefs();
    Bun.gc(true);
    references.forEach((reference, i) => same(reference.deref() === map.get(i), true));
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

  // A directory that stopped growing would leave every later key a list of segments to walk.
  sparseDirectoryIsGivenUp() {
    const before = numberOfStripedTables();
    const map = new Map();
    onThreads(1, () => {
      for (const step of [1, 1346269]) {
        striped(map);
        for (let i = 0; i < 300; i++) map.set(i * step, i);
      }
    });
    same(numberOfStripedTables() <= before, true);
    same(map.size, 599);
  },
};

function fillCage(map) {
  const ends = onThreads(3, index => {
    let key = index;
    try {
      for (; ; key += 3) map.set(key, key);
    } catch (error) {
      same(error instanceof RangeError, true);
    }
    for (let each = index; each < key; each += 3000) same(map.get(each), each);
    return (key - index) / 3;
  });
  return ends[0] + ends[1] + ends[2];
}

// In each round one other thread uses new tables, which lie where those of earlier rounds did.
function staysUnstriped(threads, make, use) {
  const state = { turn: -1, tables: null };
  const pass = turn => Atomics.store(state, "turn", turn);
  // Threads that slept would share a VM.
  const waitFor = turn => {
    while (Atomics.load(state, "turn") !== turn);
  };
  onThreads(threads + 1, index => {
    for (let round = 0; round < 6; round++) {
      if (index === threads) {
        state.tables = Array.from({ length: 4 }, () => make(round));
        Bun.gc(true);
        (pass(round), waitFor(-1));
        same(numberOfStripedTables(), 0);
      } else if (index === round % threads) (waitFor(round), state.tables.forEach(use), pass(-1));
    }
  });
}

const casesWithDefaults = {
  contentionOutlastsEdenCollections() {
    const map = new Map([[1n, 0]]);
    const state = { turn: 0, wasStriped: false };
    const before = numberOfStripedTables();
    onThreads(2, index => {
      for (let turn = index; turn < 16; turn += 2) {
        while (Atomics.load(state, "turn") !== turn);
        for (let write = 0; write < 8; write++) {
          // A copy shares the lock every time, which a lookup does not.
          for (let i = 0; i < 300; i++) same(new Map(map).size, 1);
          map.set(1n, write);
        }
        // A copy settles the table too, so its stripes may not outlive this collection.
        state.wasStriped ||= heapStats().objectTypeCounts.StripedTable > before;
        edenGC();
        Atomics.add(state, "turn", 1);
      }
    });
    same(state.wasStriped, true);
    same(map.get(1n), 7);
  },

  deadTablesLeaveNoContention() {
    const use = table => {
      for (let key = 0n; key < 40n; key++) {
        for (let i = 0n; i < 300n; i++) same(table.get(key + i), undefined);
        table.set(key, 0);
      }
    };
    staysUnstriped(3, () => new Map([[-1, 0]]), use);
  },

  deadTablesLeaveNoSoughtStrings() {
    const entries = Array.from({ length: 10000 }, (_, i) => ["k" + i, i]);
    const use = table => {
      if (table.size === 1) table.set(1n, 0);
      else for (let pass = 0; pass < 4; pass++) for (const [key, value] of entries) same(table.get(key), value);
    };
    staysUnstriped(1, round => new Map(entries.slice(round < 2 ? 0 : -1)), use);
  },
};

// For a small BUN_JSC_markedBlockCageSizeInMB.
const casesWithoutMemory = {
  insertionThrows() {
    fillCage(striped(new Map()));
  },

  // The one that is cleared or iterated is still striped when the cage is full.
  stripedMapsAreSettled() {
    const [cleared, iterated] = [striped(new Map()), striped(new Map())];
    const withBoth = numberOfStripedTables();
    onThreads(2, index => {
      for (let key = index; key < 200_000; key += 2) (cleared.set(key, key), iterated.set(key, key));
    });
    same(withBoth >= 2 && numberOfStripedTables() >= withBoth, true);
    const ballast = { last: null };
    let count = 0;
    let left = 0;
    try {
      for (;;) ballast.last = [ballast.last, new Array(200).fill(0)];
    } catch (error) {
      same(error instanceof RangeError, true);
      try {
        for (const _ of iterated.keys()) count++;
        cleared.clear();
      } catch (error) {
        // There need not be room for the empty table.
        same(error instanceof RangeError, true);
        left = 200_000;
      } finally {
        while (ballast.last) (same(ballast.last[1].length, 200), (ballast.last = ballast.last[0]));
      }
    }
    same(count, 200_000);
    same(cleared.size, left);
  },

  fullMapCanBeRead() {
    const map = new Map();
    let count = fillCage(map);
    for (const _ of map.keys()) count--;
    same(count, 0);
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  (cases[name] ?? casesWithDefaults[name] ?? casesWithoutMemory[name])();
  console.log(name);
}
