// Striped tables that are settled at awkward moments. Prints the name of the case if it has passed. Argument: case.
// For BUN_JSC_contendedWritesToStripeMap=1 and BUN_JSC_pauseFactorAfterSettlingMap=0.
import { heapStats } from "bun:jsc";

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}

function numberOfStripedTables() {
  Bun.gc(true);
  return heapStats().objectTypeCounts.StripedTable ?? 0;
}

function striped(map) {
  map.set(-1n, 0).delete(-1n);
  return map;
}

// A store to a property holds the lock of its object, and lets go of it while the setter runs. Any use of
// the entries would take the lock anew and settle them, so this counts the tables that are left.
function settlesBehindSetters(stripe) {
  const maps = Array.from({ length: 20 }, () => new Map([[1, 1]]));
  const storeTo = index => {
    if (index === maps.length) return same(numberOfStripedTables() >= maps.length, true);
    Object.defineProperty(maps[index], "property" + index, {
      set() {
        stripe(maps[index]);
        storeTo(index + 1);
      },
    });
    Reflect.set(maps[index], "property" + index, 0);
  };
  storeTo(0);
  same(numberOfStripedTables() < maps.length / 2, true);
  for (const map of maps) same([...map].join(" "), "1,1 2,2");
}

function hasKeysInOrder(map, count) {
  let expected = 0;
  for (const key of map.keys()) if (key !== expected++ || map.get(key) !== key + 1) return false;
  return expected === count;
}

const cases = {
  holderHasCalledJavaScript() {
    settlesBehindSetters(map => striped(map.set(2, 2)));
  },

  holderHasWaitedForAnotherThread() {
    settlesBehindSetters(map => new Thread(() => striped(map.set(2, 2))).join());
  },

  // The rest are for a small cage.
  tableFillsTheHeap() {
    const map = new Map([[0, 1]]);
    new Thread(() => map.size).join();
    striped(map);
    same(numberOfStripedTables() > 0, true);
    let count = 0;
    try {
      for (; ; count++) map.set(count, count + 1);
    } catch (error) {
      same(error.name, "RangeError");
    }
    same(count > 100000 && hasKeysInOrder(map, count + map.has(count)), true);
  },

  othersFillTheHeap() {
    const map = striped(new Map([[0, 1]]));
    new Thread(() => {
      for (let key = 0; key < 200000; key++) map.set(key, key + 1);
    }).join();
    same(numberOfStripedTables() > 0, true);
    const model = new Set(Array.from({ length: 80000 }, (_, key) => key));
    const ballast = [];
    try {
      for (;;) ballast.push(new Set(model));
    } catch (error) {
      same(error.name, "RangeError");
    }
    same(hasKeysInOrder(map, 200000), true);
    for (const set of ballast) same(set.size, model.size);
  },

  deadTablesGiveTheirRoomBack() {
    const kept = [];
    for (let round = 0; round < 80; round++) {
      for (let i = 0; i < 100; i++) kept[i] = striped(new Map([[1, 1]]));
      same(numberOfStripedTables() >= 100, true);
    }
    for (const map of kept) same(map.size, 1);
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
