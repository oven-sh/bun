// Races on what compiled code does to shared values without calling the runtime. Each case runs long enough to fill the caches that lead there.
// Prints the name of each case that has passed. Arguments: [case] [scale].
const scale = Number(process.argv[3] ?? 1);

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function oneOf(actual, ...expected) {
  if (!expected.includes(actual)) throw new Error(`unexpected ${typeof actual} ${String(actual)}`);
}
// The build knows nothing of what comes out.
const hidden = value => new WeakRef([value]).deref()[scale > 0 ? 0 : "x"];

// Every function visits every object on a thread of its own, and they keep in step.
function lockstep(make, ...fns) {
  const objects = Array.from({ length: 1500 * scale }, (_, i) => hidden(make(i)));
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  let failure;
  function visit(fn) {
    for (let i = 0; i < objects.length; i++) {
      if (i % 25 === 0) {
        const goal = (Math.floor(Atomics.add(arrived, 0, 1) / fns.length) + 1) * fns.length;
        for (let spins = 0, seen; (seen = Atomics.load(arrived, 0)) < goal; spins++) {
          if (spins > 20000) Atomics.wait(arrived, 0, seen, 1);
        }
      }
      try {
        fn(objects[i], i);
      } catch (error) {
        failure ??= error;
      }
    }
  }
  for (const thread of fns.map(fn => new Thread(visit, fn))) thread.join();
  if (failure) throw failure;
  Bun.gc(false);
  return objects;
}

class Point {
  x = 1;
  method() {
    return "method";
  }
}
const kindsOfObjects = [
  () => ({ x: 1 }),
  () => new Point(),
  () => structuredClone({ x: 1 }),
  () => Object.assign(Object.create(Point.prototype), { x: 1 }),
];
const anyObject = i => kindsOfObjects[(i >> 8) % kindsOfObjects.length]();

const cases = {
  elementsWhileStorageChanges() {
    const read = list => {
      for (let i = -1; i <= list.length; i++) oneOf(list[i], 7, 0.5, "text", undefined);
      same(list[2 ** 32 + (list.length % 2)], undefined);
    };
    lockstep(
      () => Array.from({ length: 40 }, () => 7),
      read,
      read,
      (list, i) => {
        list[3] = 0.5;
        list[4] = "text";
        if (i % 3 === 0) list.shift();
        else if (i % 3 === 1) list.length = 2;
        else list.unshift(7, 7);
      },
    );
  },

  vectorsGrowAndWiden() {
    const lists = lockstep(
      i => (i & 1 ? [i] : [i + 0.5]),
      list => {
        for (let k = 0; k < 20; k++) list.push(1);
      },
      (list, i) => {
        for (let k = 0; k < 20; k++) list.push(i & 2 ? { valueOf: () => 100 } : 100);
      },
      list => {
        for (let k = 0; k < 4; k++) {
          list.push(1e4, 2e4);
          list.push(...[1e4, 2e4]);
          list.push(1e4, 2e4, 1e4, 2e4, 1e4, 2e4);
        }
      },
      list => {
        for (let k = 1; k < list.length; k++) oneOf(+list[k], 1, 100, 1e4, 2e4);
      },
    );
    for (const list of lists) {
      same(
        list.slice(1).reduce((a, b) => a + b),
        602020,
      );
      list.forEach((value, k) => k && value === 1e4 && same(list[k + 1], 2e4));
    }
  },

  storesSurviveGrowth() {
    const lists = lockstep(
      i => [0, i],
      list => {
        for (let k = 2; k < 40; k++) list[k] = k < 20 ? k : [k];
      },
      list => {
        for (let k = 0; k < 40; k++) list[0]++;
      },
    );
    for (const list of lists) same(`${list[0]} ${list.length} ${list[19]} ${list[39]}`, "40 40 19 39");
  },

  spreadOfChangingList() {
    const take = hidden((...values) => values.forEach(value => oneOf(value, 1, 0.5, "a", undefined)));
    const call = list => {
      for (let k = 0; k < 4; k++) take.apply(null, list);
    };
    lockstep(
      i => Array.from({ length: i % 6 }, () => 1),
      call,
      call,
      list => {
        list.push(0.5);
        list.push("a");
        list.shift();
        list.length = 0;
      },
    );
  },

  propertiesAreAdded() {
    const names = Array.from({ length: 14 }, (_, k) => "name" + k);
    const objects = lockstep(
      anyObject,
      (o, i) => {
        o.first = [i];
        o.second = i;
        o.third = i + 0.5;
      },
      (o, i) => {
        for (const name of names) o[name] = { name, i };
      },
      (o, i) => {
        for (let k = 0; k < 4; k++) {
          o.x++;
          oneOf(o.first?.[0], undefined, i);
          oneOf(o.third, undefined, i + 0.5);
          oneOf(o.name0?.name, undefined, "name0");
          oneOf(o.name9?.name, undefined, "name9");
        }
      },
    );
    objects.forEach((o, i) => {
      same(
        Object.keys(o)
          .filter(key => !names.includes(key))
          .join(),
        "x,first,second,third",
      );
      same(
        Object.keys(o)
          .filter(key => o[key].name === key && o[key].i === i)
          .join(),
        names.join(),
      );
      same(`${o.x} ${o.first} ${o.second}`, `5 ${i} ${i}`);
    });
  },

  fieldsAreCreatedByName() {
    function make(i) {
      const o = { id: i };
      if (scale < 0) {
        o.count = 1;
        o.label = "a";
        o.any = hidden(1);
      }
      return o;
    }
    const store = (o, key, value) => void (o[hidden(key)] = value);
    const objects = lockstep(
      make,
      (o, i) => {
        store(o, "count", i);
        store(o, "any", [i]);
      },
      (o, i) => {
        if (i & 256) store(o, "extra", i);
        store(o, "label", "l" + i);
        store(o, "count", i);
      },
      o => {
        for (const key of Object.keys(o)) same(o[key] === undefined, false);
      },
    );
    objects.forEach((o, i) =>
      same(Object.entries(o).sort().join(), `any,${i},count,${i},${i & 256 ? `extra,${i},` : ""}id,${i},label,l${i}`),
    );
  },

  placeOfCachedReadIsReused() {
    const read = o => {
      for (let k = 0; k < 40; k++) {
        oneOf(o.gone, "gone", undefined);
        oneOf(o.x, 1, undefined);
      }
    };
    lockstep(
      i => Object.assign(anyObject(i), { [hidden("gone")]: "gone" }),
      read,
      read,
      (o, i) => {
        delete o.gone;
        o[hidden("other")] = "other";
        if (i % 100 === 0) Object.defineProperty(o, "x", { get: () => 1 });
      },
    );
  },

  cachedReadSeesNewProperty() {
    for (let round = 0; round < 5; round++) {
      const prototype = hidden({});
      const o = hidden(Object.create(prototype));
      const progress = { turns: 0 };
      const reader = new Thread(() => {
        while (o.arrived === undefined) progress.turns++;
        return o.arrived;
      });
      while (progress.turns < 10000);
      (round & 1 ? o : prototype).arrived = round;
      same(reader.join(), round);
    }
  },

  dictionaryIsUpdatedWhileItGrows() {
    for (const counts of [{}, structuredClone({})]) {
      const count = words => () => {
        for (const word of words.split(" ")) counts[word] = [(counts[word]?.[0] ?? 0) + 1];
      };
      const turns = lockstep(
        () => 0,
        count("one two three"),
        count("four five"),
        (_, i) => {
          counts["key" + i] = i;
          if (i % 3 === 0) delete counts["key" + (i - 1)];
        },
      ).length;
      Object.defineProperty(counts, "five", { writable: false });
      try {
        count("five")();
      } catch {}
      for (const word of ["one", "two", "three", "four", "five"]) same(counts[word][0], turns);
    }
  },

  restrictedObjectsGetNoFields() {
    const make = () => {
      const o = {};
      if (scale < 0) o.optional = 1;
      return o;
    };
    const fill = o => {
      o.optional = 1;
      o[hidden("extra")] = 2;
    };
    const read = o => o.optional + o.extra;
    const objects = Array.from({ length: 300 }, () => Thread.restrict(make()));
    for (const o of objects) {
      fill(hidden(make()));
      fill(o);
      same(read(o), 3);
    }
    new Thread(() => {
      for (const o of objects) {
        for (const own of [make(), Thread.restrict(make())]) {
          fill(own);
          read(own);
        }
        for (const access of [o => o.optional, read, fill]) {
          let name;
          try {
            access(o);
          } catch (error) {
            name = error.name;
          }
          same(name, "ConcurrentAccessError");
        }
      }
    }).join();
  },

  tablesGrow() {
    const insert =
      keyOf =>
      ({ map, set }) => {
        for (let k = 0; k < 20; k++) {
          map.set(keyOf(k), [k]);
          set.add(keyOf(k));
          set.add(-1);
        }
      };
    const texts = Array.from({ length: 20 }, (_, k) => "key" + k);
    const tables = lockstep(
      () => ({ map: new Map(), set: new Set() }),
      insert(k => k),
      insert(k => texts[k]),
      ({ map, set }) => {
        for (let k = 0; k < 20; k++) if (set.has(k)) same(map.get(k)[0], k);
        for (const [key, [k]] of map) oneOf(key, k, texts[k]);
      },
    );
    for (const { map, set } of tables) {
      same(`${map.size} ${set.size}`, "40 41");
      texts.forEach((text, k) => same(map.get(text)[0] + map.get(k)[0], 2 * k));
    }
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
