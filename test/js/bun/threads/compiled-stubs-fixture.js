// Races on what compiled code does to shared values without calling the runtime. Each case runs long enough to fill the caches that lead there.
// Prints the name of each case that has passed. Arguments: [case] [scale].
const scale = Number(process.argv[3] ?? 1);

// Plain accesses may be reordered. x64 keeps two loads or two stores in order, and a fence would only hide a short race.
const fenceWord = new Int32Array(new SharedArrayBuffer(4));
const isOrdered = process.arch === "x64";
function keepOrder() {
  if (isOrdered) return;
  Atomics.store(fenceWord, 0, 0);
  Atomics.load(fenceWord, 0);
}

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

// Lets two threads go on at the same moment, if both are running.
function meet(o) {
  Atomics.add(o, "arrived", 1);
  for (let spins = 0; spins < 2000 && Atomics.load(o, "arrived") < 2; spins++);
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

  methodsOfRestrictedReceivers() {
    for (const [make, call] of [
      [() => new Map(), o => o.get(1)],
      [() => new Set(), o => o.has(1)],
      [() => [1], o => o.push(1)],
      [() => [1], o => o.pop()],
    ]) {
      const restricted = hidden(Thread.restrict(make()));
      new Thread(() => {
        for (let i = 0; i < 10; i++) call(hidden(make()));
        let name;
        try {
          call(restricted);
        } catch (error) {
          name = error.name;
        }
        same(name, "ConcurrentAccessError");
      }).join();
    }
  },

  setsFindSubstringsOfWideText() {
    const set = hidden(new Set(["alpha", "g\u4e2dmma"]));
    const text = hidden("alpha g\u4e2dmma delta");
    for (let i = 0; i < 300; i++) same(set.has(hidden(text.slice((i % 3) * 6, (i % 3) * 6 + 5))), i % 3 < 2);
  },

  methodsOfRestrictedRegExps() {
    const { prototype } = RegExp;
    const flagsOf = Object.getOwnPropertyDescriptor(prototype, "flags").get;
    const once = /1/;
    const all = /1/g;
    const calls = [
      // The build knows what these two are.
      () => prototype.exec.call(once, "1"),
      () => prototype.exec.call(all, "1"),
      () => prototype.test.call(once, "1"),
      () => prototype.test.call(all, "1"),
      ...[once, all].flatMap(regExp => [
        () => prototype.exec.call(hidden(regExp), "1"),
        () => prototype.test.call(hidden(regExp), "1"),
        () => prototype[Symbol.search].call(hidden(regExp), "1"),
        () => prototype.compile.call(hidden(regExp), "2"),
        () => flagsOf.call(hidden(regExp)),
        () => Reflect.apply(hidden(prototype.exec), regExp, ["1"]),
        () => regExp.exec("1"),
        () => regExp.test("1"),
      ]),
    ];
    new Thread(() => [once, all].forEach(regExp => Thread.restrict(regExp))).join();
    for (const call of calls) {
      let name;
      try {
        call();
      } catch (error) {
        name = error.name;
      }
      if (name !== "ConcurrentAccessError") throw new Error(`${call} gave ${name}`);
    }
  },

  lastIndexOfRegExpThatIsRestrictedLater() {
    const regExp = hidden(/a/g);
    const started = new Int32Array(1);
    const thread = new Thread(() => {
      try {
        // Nothing here synchronizes, which would make the thread forget the RegExp.
        for (let i = 0; i < 2e9; i++) {
          regExp.lastIndex = i & 7;
          if (i === 100) started[0] = 1;
        }
      } catch (error) {
        return error.name;
      }
    });
    while (!Atomics.load(started, 0));
    Thread.restrict(regExp);
    same(thread.join(), "ConcurrentAccessError");
  },

  wordsOfViews() {
    const fixed = new ArrayBuffer(32);
    const resizable = new ArrayBuffer(32, { maxByteLength: 64 });
    const views = [new Uint8Array(fixed, 8, 5), new Uint16Array(fixed, 4, 3), new Uint8Array(resizable, 2)];
    const readOften = expected =>
      new Thread(() => {
        const words = view => [view.byteLength, view.byteOffset, view[hidden("length")]];
        for (let i = 0; i < 100; i++) same(views.map(view => words(hidden(view))).join(" "), expected);
      }).join();
    readOften("5,8,5 6,4,3 30,2,30");
    fixed.transfer();
    resizable.resize(40);
    readOften("0,0,0 0,0,0 38,2,38");
  },

  ownPropertyTestAsValue() {
    const has = hidden(Object.prototype.hasOwnProperty);
    const symbol = Symbol();
    const object = hidden({ own: 1, gone: 2, 3: 3, [symbol]: 4 });
    const keys = ["own", "gone", "toString", "never", 3, 4, symbol, undefined];
    const askOften = expected => {
      for (let i = 0; i < 100; i++) same(keys.map(key => has.call(object, key)).join(), expected);
    };
    askOften("true,true,false,false,true,false,true,false");
    new Thread(() => delete object.gone).join();
    askOften("true,false,false,false,true,false,true,false");
  },

  sourceOfSpreadRunsCode() {
    const withDefault = source => ({ first: 0, ...hidden(source) });
    const writeOnOtherThread = source => {
      const done = new Int32Array(1);
      const thread = new Thread(() => {
        source.added = source.later = 2;
        Atomics.store(done, 0, 1);
      });
      // It spins, since whoever blocks lets go of its locks.
      while (!Atomics.load(done, 0));
      thread.join();
    };
    const makers = [
      act => ({
        get value() {
          return (act(this), 1);
        },
        later: 0,
      }),
      act =>
        new Proxy(
          { value: 1, later: 0 },
          { get: (target, key, proxy) => (key === "value" && act(proxy), target[key]) },
        ),
    ];
    for (let i = 0; i < 20; i++) {
      for (const make of makers) {
        same(withDefault({ value: i, later: 0 }).value, i);
        for (const act of [
          source => (source.later = 2),
          source => new Thread(() => (source.later = 2)).join(),
          writeOnOtherThread,
        ])
          same(JSON.stringify(withDefault(make(act))), '{"first":0,"value":1,"later":2}');
        const source = make(() => hidden(null).x);
        let thrown;
        try {
          withDefault(source);
        } catch (error) {
          thrown = error.name;
        }
        same(thrown, "TypeError");
        writeOnOtherThread(source);
      }
    }
  },

  runsOfHolesAreJoined() {
    const list = hidden([, "", , "", null, "a", , "a", 1.5]);
    list.length = 70_010;
    for (const separator of ["", ",", "ab"])
      same(list.join(separator), `-----a--a-1.5${"-".repeat(70_001)}`.replaceAll("-", separator));
  },

  atomicsOnIntegers() {
    const start = 2 ** 31 - 30;
    const count = o => {
      for (let k = 0; k < 20; k++) {
        Atomics.add(o, "up", 1);
        Atomics.sub(o, "down", 1);
        for (let seen; (seen = Atomics.load(o, "swapped")) !== Atomics.compareExchange(o, "swapped", seen, seen + 1););
        Atomics.add(o, "taken", Atomics.exchange(o, "token", 1));
        same(Atomics.store(o, "last", k), k);
        same(Atomics.compareExchange(o, "text", 0, 1), "text");
      }
    };
    const make = i =>
      i & 1
        ? { up: start, down: -start, swapped: 0, taken: 0, token: 0, last: "", text: "text" }
        : { text: "text", last: 0.5, token: 0, taken: 0, swapped: 0, down: -start, up: start, more: i };
    for (const o of lockstep(make, count, count, count))
      same([o.up, o.down, o.swapped, o.taken, o.last].join(), [start + 60, -start - 60, 60, 59, 19].join());
  },

  atomicsOnMoreFieldsThanAreRemembered() {
    // prettier-ignore
    const o = { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0, h: 0, i: 0, j: 0, k: 0, l: 0, m: 0, n: 0, o: 0, p: 0, q: 0, r: 0, s: 0, t: 0 };
    const keys = Object.keys(o);
    const count = () => {
      for (let round = 0; round < 100; round++)
        keys.forEach((key, i) => Atomics.add(o, key, i) + Atomics.add(o, key, i));
    };
    for (const thread of [new Thread(count), new Thread(count)]) thread.join();
    keys.forEach((key, i) => same(o[key], 400 * i));
  },

  atomicsSeeChangedObjects() {
    const make = () => hidden({ n: 0 });
    const outcome = o => {
      try {
        return Atomics.add(o, "n", 1);
      } catch (error) {
        return error.name;
      }
    };
    const restricted = Thread.restrict(make());
    new Thread(() => {
      for (const change of [
        Object.freeze,
        o => delete o.n,
        o => Object.defineProperty(o, "n", { writable: false }),
        o => Object.defineProperty(o, "n", { get: () => 1 }),
      ]) {
        const o = make();
        for (let i = 0; i < 5; i++) same(outcome(o), i);
        change(o);
        same(outcome(o), "TypeError");
      }
      same(outcome(make()), 0);
      same(outcome(restricted), "ConcurrentAccessError");
    }).join();
  },

  atomicsSynchronize() {
    const turn = { n: 0 };
    const above = hidden(Object.create(hidden({ name: "far" })));
    const o = hidden(Object.create(above));
    const rounds = 20 * scale;
    const reader = new Thread(() => {
      const wrong = [];
      for (let i = 0; i < rounds; i++) {
        while (Atomics.load(turn, "n") !== 2 * i + 1);
        for (let k = 0; k < 200; k++) if (o.name !== (i & 1 ? "far" : "near")) wrong.push(i);
        Atomics.add(turn, "n", 1);
        Atomics.notify(turn, "n");
      }
      return wrong.join();
    });
    for (let i = 0; i < rounds; i++) {
      if (i % 8 === 7) Bun.gc(true);
      if (i & 1) delete above.name;
      else above.name = "near";
      Atomics.add(turn, "n", 1);
      while (Atomics.load(turn, "n") & 1) Atomics.wait(turn, "n", 2 * i + 1);
    }
    same(reader.join(), "");
  },

  // Each thread stores to one place and loads the other. At least one of them has to see the other's store.
  atomicsHaveOneOrder() {
    // These are reached without a lock, under a lock and as memory.
    const places = [
      () => [{ n: 0 }, "n"],
      () => [hidden(JSON.parse(hidden('{"parsed":0}'))), "parsed"],
      () => [[0], 0],
      () => [new Int32Array(1), 0],
    ];
    const visit = side => pair => {
      const [mine, myKey] = pair.places[side];
      const [theirs, theirKey] = pair.places[1 - side];
      meet(pair);
      Atomics.store(mine, myKey, 1);
      pair.seen[side] = Atomics.load(theirs, theirKey);
    };
    const make = i => ({ arrived: 0, places: [places[i & 3](), places[(i >> 2) & 3]()], seen: [0, 0] });
    for (const { seen } of lockstep(make, visit(0), visit(1))) oneOf(seen[0] + seen[1], 1, 2);
  },

  newObjectsAreSeenWhole() {
    const ways = [
      [(o, value) => (o.field = value), o => o.field],
      [(o, value) => (o[hidden("extra")] = value), o => o.extra],
      [(o, value) => (o.list[0] = value), o => o.list[0]],
      [(o, value) => o.list.push(value), o => o.list[1]],
      [(o, value) => o.map.set(1, value), o => o.map.get(1)],
      [(o, value) => o.set(value), o => o.get()],
      [(o, value) => Atomics.store(o, "field", value), o => Atomics.load(o, "field")],
    ];
    lockstep(
      () => {
        let variable;
        return { arrived: 0, field: null, list: [0], map: new Map(), set: v => (variable = v), get: () => variable };
      },
      (o, i) => {
        meet(o);
        ways[i % ways.length][0](o, { number: i + 0.5, list: [i, { i }], text: "n" + i, closure: () => i });
      },
      (o, i) => {
        const read = ways[i % ways.length][1];
        meet(o);
        let value;
        for (let spins = 0; spins < 500 && !value; spins++) value = read(o);
        if (!value) return;
        same(value.closure(), i);
        same(value.list[1].i, i);
        same(value.number, i + 0.5);
        same(value.text, "n" + i);
      },
    );
  },

  // A poll and an access by name would take the posted change themselves, so neither lies between the fill and the conversion.
  conversionAfterAtomicsSeesNewMethod() {
    for (let round = 0; round < 8 * scale; round++) {
      class Base {}
      class Derived extends Base {
        x = 1;
      }
      const change = { isMade: 0 };
      const turns = new Int32Array(new SharedArrayBuffer(4));
      const reader = new Thread(() => {
        const o = hidden(new Derived());
        const bytes = new Uint8Array(1 << 22);
        for (let turn = 0; ; turn++) {
          Atomics.store(turns, 0, turn);
          bytes.fill(turn);
          const isMade = Atomics.load(change, "isMade");
          const number = o * 1;
          if (isMade) return number;
        }
      });
      while (Atomics.load(turns, 0) < 30);
      hidden(Base.prototype).valueOf = () => round;
      Atomics.add(change, "isMade", 1);
      same(reader.join(), round);
    }
  },

  assignedObjectIsPublished() {
    const read = box => {
      for (let k = 0; k < 10; k++) {
        const { copy } = box;
        if (copy) oneOf(JSON.stringify(copy), '{"a":1,"b":"two","c":[3]}', '{"a":1.5,"b":"two","c":[3]}');
      }
    };
    lockstep(
      () => ({ source: { a: 1, b: "two" }, copy: null }),
      box => {
        for (let k = 0; k < 3; k++) box.copy = Object.assign({ a: 0 }, box.source, { c: [3] });
      },
      box => (box.source.a = 1.5),
      read,
    );
    lockstep(
      () => ({ source: { a: 1 }, calls: 0, copy: null }),
      box => {
        box.copy = Object.assign(
          { a: 0 },
          box.source,
          hidden(null),
          hidden({
            get b() {
              return ++box.calls;
            },
          }),
          hidden("x"),
        );
        same(JSON.stringify(box.copy), '{"0":"x","a":1,"b":1}');
      },
    );
    // This target is published first, so what another thread adds has to stay.
    const boxes = lockstep(
      () => ({ source: { a: 1, b: "two" }, copy: null, added: undefined }),
      box => {
        const copy = {};
        box.copy = copy;
        Object.assign(copy, box.source, { c: 3 });
      },
      box => {
        for (let k = 0; k < 200 && !box.added; k++) if (box.copy) box.added = box.copy.d = 4;
      },
    );
    for (const { copy, added } of boxes) same(Object.keys(copy).sort().join(""), added ? "abcd" : "abc");
  },

  // A copy in bulk stores the extra properties before the fields. No branch lies between the literal and the assignment.
  publishedTargetIsAssignedInOrder() {
    const source = JSON.parse('{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1,"h":1,"last":1}');
    const box = { target: {}, overlaps: 0, isDone: 0 };
    const publish = hidden(target => void (box.target = target));
    const reader = new Thread(() => {
      const fence = new Int32Array(new SharedArrayBuffer(4));
      while (!Atomics.load(box, "isDone")) {
        const { target } = box;
        for (let k = 0; k < 200; k++) {
          if (!("last" in target)) continue;
          Atomics.add(fence, 0, 1);
          same(Atomics.load(target, "h"), 1);
          if (k) Atomics.add(box, "overlaps", 1);
          break;
        }
      }
    });
    for (let i = 0; i < 100_000 * scale && Atomics.load(box, "overlaps") < 4000 * scale; i++) {
      const target = { a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0, h: 0 };
      publish(target);
      Object.assign(target, source);
    }
    Atomics.store(box, "isDone", 1);
    reader.join();
  },

  assignedFieldsAreListedInOrder() {
    const make = i => (i < 0 ? { arrived: 0, a: 0, b: 0, c: 0, d: 0, e: 0, f: 0, g: 0, h: 0 } : { arrived: 0 });
    const source = hidden(JSON.parse('{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1,"h":1,"x0":1,"x1":1,"x2":1}'));
    const fields = hidden(JSON.parse('{"a":1,"b":1,"c":1,"d":1,"e":1,"f":1,"g":1,"h":1}'));
    const objects = lockstep(
      i => {
        const o = make(i);
        if (scale < 0) o.a = o.b = o.c = o.d = o.e = o.f = o.g = o.h = 0;
        return o;
      },
      (o, i) => (meet(o), Object.assign(o, i & 1 ? source : fields)),
      o => {
        meet(o);
        for (let k = 0; k < 40; k++) {
          if ("x0" in o) (keepOrder(), same(o.h, 1));
          if (o.c === 1) (keepOrder(), same(Object.keys(o)[2], "b"));
        }
        o.other = 1;
      },
    );
    objects.forEach((o, i) => same(Object.keys(o).length, i & 1 ? 13 : 10));
  },

  sourcesOfCopiesChange() {
    const names = ["a", "b", "c", "d", ...Array.from({ length: 8 }, (_, i) => "extra" + i)];
    const check = copy => {
      const keys = Object.keys(copy).filter(key => names.includes(key));
      const first = names.indexOf(keys[0]);
      keys.forEach((key, k) => same(key, names[first + k]));
      for (const name of names) same(copy[name], keys.includes(name) ? name : undefined);
    };
    const ways = [
      o => ({ ...o }),
      o => ({ ...o, last: 1 }),
      o => ({ first: 1, ...o }),
      o => Object.assign({}, o),
      ({ arrived, ...rest }) => rest,
    ];
    const record = () => {
      const o = { arrived: 0 };
      if (scale < 0) o.a = o.b = o.c = o.d = "";
      return o;
    };
    for (const way of ways) {
      lockstep(
        i => (i & 256 ? record() : structuredClone({ arrived: 0 })),
        o => {
          meet(o);
          const copies = [];
          for (let k = 0; k < 12; k++) copies.push(way(o));
          copies.forEach(check);
        },
        o => {
          meet(o);
          for (const name of names) o[name] = name;
          delete o.a;
        },
      );
    }
  },

  // The compiler knows the layouts here.
  smallWeakMapIsRehashedInPlace() {
    // A key moves when the one that took its place first has gone.
    const keys = Array.from({ length: 251 }, () => ({}));
    const box = { map: new WeakMap([[keys[0], 0]]), newest: 0, isDone: 0 };
    const readers = [key => box.map.get(key), hidden(new Proxy(WeakMap.prototype.get, {})).bind(box.map)].map(
      get =>
        new Thread(() => {
          while (!Atomics.load(box, "isDone")) {
            const i = Atomics.load(box, "newest");
            const found = get(keys[i % 251]);
            if (found !== i && Atomics.load(box, "newest") < i + 6) same(found, i);
          }
        }),
    );
    for (let i = 1; i < 500_000 * scale; i++) {
      box.map.set(keys[i % 251], i);
      Atomics.store(box, "newest", i);
      box.map.delete(keys[(i + 245) % 251]);
    }
    Atomics.store(box, "isDone", 1);
    for (const reader of readers) reader.join();
  },
  namedPropertiesOfArrayAreOverwritten() {
    const arrays = lockstep(
      () => Object.assign([0], hidden({ arrived: 0, "-1": 0 })),
      array => {
        meet(array);
        for (let k = 1; k <= 200; k++) {
          if (k & 1) array[-1] = k;
          else Reflect.set(array, -1, k);
          same(array[-1], k);
        }
      },
      array => {
        meet(array);
        for (let k = 2; k < 40; k++) array.push((array[-k] = k));
      },
    );
    for (const array of arrays) same(array[-1] + array[-39] + array.length, 278);
  },
  sourcesOfCopiesInLineChange() {
    const box = { whole: { u: 0, v: "v", w: "w" }, losing: { p: 0, q: "q", r: "r" }, isDone: 0 };
    const reader = new Thread(() => {
      while (!Atomics.load(box, "isDone")) {
        const whole = hidden({ ...box.whole });
        oneOf(Object.keys(whole).join(), "u,v,w", "u,v,w,added");
        oneOf(whole.v, "v", 0.5);
        oneOf(Object.values(box.whole)[1], "v", 0.5);
        for (let k = 0; k < 20; k++) {
          const { p, ...rest } = box.losing;
          same(rest.r, "r");
          same(rest.q, "q" in rest ? "q" : undefined);
        }
      }
    });
    for (let i = 0; i < 100_000 * scale; i++) {
      const whole = (box.whole = { u: i, v: "v", w: "w" });
      const losing = (box.losing = { p: i, q: "q", r: "r" });
      whole.v = 0.5;
      Reflect.set(whole, "add" + (scale > 0 ? "ed" : ""), 1);
      delete losing.q;
    }
    Atomics.store(box, "isDone", 1);
    reader.join();
  },

  // Each heir has a structure of its own, so no cache has the answer.
  placeOfUncachedReadIsReused() {
    const names = Array.from({ length: 12 }, (_, i) => "name" + i);
    lockstep(
      i => {
        const o = i & 1 ? { arrived: 0 } : structuredClone({ arrived: 0 });
        for (const name of names) o[name] = name;
        return o;
      },
      o => {
        const trap = new Proxy({}, o);
        meet(o);
        for (let k = 0; k < 4; k++) {
          for (const name of names) oneOf(o[name], name, undefined);
          same(Object.hasOwn(o, "arrived"), true);
          same(trap.x, undefined);
        }
      },
      (o, i) => {
        meet(o);
        for (const name of names) {
          delete o[name];
          o[name + "_" + i] = "other";
        }
      },
    );
  },

  trapIsReplacedByOtherProperty() {
    const get = hidden("g") + "et";
    const box = { proxy: hidden({}), isDone: 0 };
    const reader = new Thread(() => {
      while (!Atomics.load(box, "isDone")) oneOf(box.proxy.x, "trap", undefined);
    });
    for (let i = 0; i < 60_000 * scale; i++) {
      const handler = { unused: i };
      handler[get] = () => "trap";
      box.proxy = new Proxy({}, handler);
      for (let k = i & 15; k--;) Atomics.load(box, "isDone");
      delete handler[get];
      handler[get + "Other"] = () => "other";
    }
    Atomics.store(box, "isDone", 1);
    reader.join();
  },

  keyOrdersAreAddedWhileRead() {
    const names = ["k0", "k1", "k2", "k3", "k4", "k5"];
    const fill = seed => {
      for (let i = 0; i < 2000 * scale; i++) {
        const o = {};
        if (scale < 0) o.k0 = o.k1 = o.k2 = o.k3 = o.k4 = o.k5 = 0;
        const left = [...names];
        const order = [];
        for (let code = i * seed; left.length; code = Math.floor(code / (left.length + 1))) {
          order.push(...left.splice(code % left.length, 1));
          o[order.at(-1)] = i;
          same(Reflect.ownKeys(hidden(o)).join(), order.join());
        }
      }
    };
    for (const thread of [1, 7, 11].map(seed => new Thread(fill, seed))) thread.join();
  },

  substringsAreFoundWhileTableChanges() {
    const text = Array.from({ length: 64 }, (_, i) => "a rather long word " + (100 + i)).join("");
    const word = i => text.slice(i * 22, i * 22 + 22);
    const box = { map: new Map(), isDone: 0 };
    const writer = new Thread(() => {
      for (let i = 0; !Atomics.load(box, "isDone"); i++) {
        const { map } = box;
        map.set(word(8 + (i % 56)), -1);
        map.delete(word(8 + ((i + 50) % 56)));
      }
    });
    try {
      for (let round = 0; round < 1000 * scale; round++) {
        const map = new Map();
        for (let i = 0; i < 8; i++) map.set(word(i), i);
        box.map = map;
        for (let i = 0; i < 256; i++) {
          if (i % 64 < 8) same(map.get(word(i % 64)), i % 64);
          else oneOf(map.get(word(i % 64)), -1, undefined);
        }
      }
    } finally {
      Atomics.store(box, "isDone", 1);
    }
    writer.join();
  },

  substringsOfBothWidthsAreFound() {
    const words = ["alpha", "beta", "gamma"];
    for (const encoding of ["latin1", "utf16le"]) {
      const keys = words.slice(0, 2).map(word => Buffer.from(word, encoding).toString(encoding));
      const set = hidden(new Set(keys));
      const map = hidden(new Map(keys.map((key, i) => [key, i])));
      same(new Thread(() => set.size + map.size).join(), 4);
      for (const last of ["last", "日本語"]) {
        const text = hidden([...words, last]).join(" ");
        for (let i = 0; i < 600; i++) {
          const word = words[i % 3];
          const start = text.indexOf(word);
          const key = hidden(text.slice(start, start + word.length));
          same(set.has(key), word !== "gamma");
          same(map.has(key), word !== "gamma");
          same(map.get(key), word !== "gamma" ? i % 3 : undefined);
        }
      }
    }
  },

  weakTablesAreReadWhileRehashed() {
    const keys = Array.from({ length: 96 }, (_, i) => ({ i }));
    const { get } = hidden(WeakMap.prototype);
    const read = tables => {
      const { map, set } = tables;
      for (let i = 0; i < 400; i++) {
        same(map.get(keys[0]), 0);
        same(Reflect.apply(get.bind(map), null, [keys[0]]), 0);
        same(set.has(keys[0]), true);
        const key = keys[i % 96];
        if (key.i < 32 && map.has(key)) same(map.get(key), key.i);
        else oneOf(map.get(key), key.i, undefined);
      }
    };
    const write =
      half =>
      ({ map, set }) => {
        for (let k = half; k < 400; k += 2) {
          const key = keys[k < 32 ? k : 32 + (k % 64)];
          map.set(key, key.i);
          set.add(key);
          if (k >= 32) same(map.delete(key) && set.delete(key), true);
        }
      };
    const all = lockstep(
      () => ({ map: new WeakMap([[keys[0], 0]]), set: new WeakSet([keys[0]]) }),
      read,
      write(0),
      write(1),
    );
    for (const { map, set } of all) {
      for (const key of keys) {
        same(map.get(key), key.i < 32 ? key.i : undefined);
        same(set.has(key), key.i < 32);
      }
    }
  },

  // The loop comes back with a newer table than the one of this thread's last step.
  loopGoesOnAfterStepsOfAnotherThread() {
    const keys = Array.from({ length: 40 }, (_, i) => i);
    const map = new Map(keys.map(key => [key, key]));
    const set = new Set(keys);
    function* keysOfMap() {
      for (const [key] of map) yield key;
    }
    function* keysOfSet() {
      for (const key of set) yield key;
    }
    for (const [loop, remove, add] of [
      [keysOfMap(), key => map.delete(key), key => map.set(key, key)],
      [keysOfSet(), key => set.delete(key), key => set.add(key)],
    ]) {
      const steps = (from, to) => {
        for (let key = from; key < to; key++) same(loop.next().value, key);
      };
      steps(0, 12);
      new Thread(() => {
        for (let key = 0; key < 10; key++) remove(key);
        for (let key = 40; key < 400; key++) add(key);
        steps(12, 14);
      }).join();
      steps(14, 400);
    }
  },

  tablesChangeUnderSteps() {
    const kept = ["a", "b", "c", "d", "e", "f"];
    const maps = [],
      sets = [];
    const make = () => {
      maps.push(new Map([["gone", "gone"], ...kept.map(key => [key, key])]));
      sets.push(new Set(["gone", ...kept]));
      return {};
    };
    const walk = (_, i) => {
      let seen = "";
      for (const [key, value] of maps[i]) {
        same(value, key);
        if (key.length === 1) seen += key;
      }
      for (const key of sets[i]) if (key.length === 1) seen += key;
      same(seen, "abcdefabcdef");
    };
    const change = (_, i) => {
      maps[i].delete("gone");
      sets[i].delete("gone");
      for (let k = 0; k < 12; k++) {
        maps[i].set(k + 0.5, k + 0.5);
        sets[i].add(k + 0.5);
      }
    };
    lockstep(make, walk, walk, change).forEach(walk);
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

  closuresGetPropertiesWhileCalled() {
    const kinds = [
      box => (a, b) => box.n,
      box =>
        function (a, b) {
          return box.n;
        },
      box => (a, b) => box.n + 0,
    ];
    const changes = [
      f => (f.extra = 1),
      f => f.prototype,
      f => Object.create(f),
      f => Object.defineProperty(f, "other", { value: 1 }),
      f => (f[0] = 1),
    ].map(hidden);
    const uses = [
      o => o.f(1, 2),
      o => o.f(),
      o => o.f(() => o, 2),
      o => o.f.apply(null, o.list),
      o => o.view.value,
      o => o.proxy.value,
      o => o.f.bind(null)(),
      o => o.list.map(o.f)[0],
      o => o.n + o.f.length - 2 + o.f.name.length,
      o => (typeof o.f === "function" ? Reflect.apply(o.f, null, o.list) : -1),
    ];
    for (let round = 0; round < 4; round++) {
      const objects = lockstep(
        n => {
          const f = kinds[n % kinds.length]({ n });
          const view = Object.defineProperty({}, "value", { get: f });
          return { arrived: 0, n, f, view, list: [1, 2], proxy: new Proxy({}, { get: f }) };
        },
        (o, i) => {
          meet(o);
          changes[i % changes.length](o.f);
          o.f.first = i;
        },
        (o, i) => {
          const use = uses[(i >> 4) % uses.length];
          meet(o);
          for (let k = 0; k < (round ? 150 : 0); k++) same(use(o), i);
          o.f.second = i;
        },
      );
      for (const { f, n } of objects) same(`${f()} ${f.first} ${f.second} ${f.length}`, `${n} ${n} ${n} 2`);
    }
  },

  closuresGetPropertiesOnTwoThreads() {
    const above = () => {};
    const uses = [
      f => same(f.prototype.constructor, f),
      f => same(f.length + f.name, "1"),
      f => same(Reflect.ownKeys(f).includes("prototype"), true),
      f => same(new f(1) instanceof f, true),
      f => same(Object.getOwnPropertyDescriptor(f, "length").value, 1),
      f => same(Object.create(f).length, 1),
      f => same(f.bind(null).length, 1),
      f => same(Object.isFrozen(Object.freeze(f)), true),
      f => Object.seal(f),
      f => Reflect.setPrototypeOf(f, above),
      f => Reflect.set(f, "extra", 1),
      f => Reflect.defineProperty(f, "other", { value: 1 }),
      f => Reflect.deleteProperty(f, "extra"),
      f => class extends f {},
    ].map(hidden);
    const make = box =>
      function (a) {
        return box.n;
      };
    const objects = lockstep(
      n => ({ arrived: 0, f: make({ n }) }),
      (o, i) => (meet(o), uses[i % uses.length](o.f)),
      (o, i) => (meet(o), uses[Math.floor(i / uses.length) % uses.length](o.f)),
    );
    objects.forEach(({ f }, n) => same(f.prototype.constructor(), n));
  },

  inheritedGetterIsReplaced() {
    const read = o => o.value;
    for (let round = 0; round < 12 * scale; round++) {
      const getter = n => ({ get: () => n, configurable: true });
      const above = hidden(structuredClone(round & 1 ? {} : { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7 }));
      const middle = Object.create(Object.defineProperty(above, "value", getter(1)));
      const o = hidden(Object.create(middle));
      const state = { step: 1, seen: 0 };
      const steps = [
        () => Object.defineProperty(above, "value", getter(2)),
        () => Object.defineProperty(above, "value", { value: 3 }),
        () => Object.defineProperty(above, "value", getter(4)),
        () => Object.defineProperty(middle, "value", getter(5)),
        () => Object.defineProperty(o, "value", { value: 6 }),
      ];
      const reader = new Thread(() => {
        try {
          for (let step = 1; step < 6; Atomics.store(state, "seen", step)) {
            step = Atomics.load(state, "step");
            for (let k = 0; k < 300; k++) oneOf(read(o), step, step + 1);
          }
        } finally {
          Atomics.store(state, "seen", 6);
        }
      });
      steps.forEach((change, i) => {
        while (Atomics.load(state, "seen") <= i);
        change();
        Atomics.store(state, "step", i + 2);
      });
      reader.join();
    }
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
