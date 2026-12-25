// Races between the thread that has made an object, which changes it without its lock, and the first other thread that uses it.
// Prints the name of each case that has passed. Arguments: [case] [scale].
const scale = Number(process.argv[3] ?? 1);

function same(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
}
function until(word, index, goal) {
  for (let spins = 0, seen; (seen = Atomics.load(word, index)) < goal; spins++) {
    if (spins > 20000) Atomics.wait(word, index, seen, 0.1);
  }
}
const together = (...fns) => fns.map((fn, index) => new Thread(fn, index)).map(thread => thread.join());

// The maker is in the middle of its steps when the others get the object.
function intrude(rounds, make, step, visits, check) {
  const word = new Int32Array(new SharedArrayBuffer(256));
  const box = { object: undefined, failure: undefined };
  const guarded = fn => {
    try {
      fn();
    } catch (error) {
      box.failure ??= error;
    }
  };
  together(
    () => {
      for (let round = 1; round <= rounds * scale; round++) {
        const object = (box.object = make());
        Atomics.store(word, 0, round);
        let steps = 0;
        guarded(() => {
          while (steps < 4000 && (steps & 15 || Atomics.load(word, 32) < round * visits.length)) step(object, steps++);
        });
        until(word, 32, round * visits.length);
        guarded(() => check(object, steps));
      }
    },
    ...visits.map(visit => () => {
      for (let round = 1; round <= rounds * scale; round++) {
        until(word, 0, round);
        guarded(() => visit(box.object));
        Atomics.add(word, 32, 1);
      }
    }),
  );
  if (box.failure) throw box.failure;
}
// The visits are far enough apart for the maker to go on without locks. On one core, each stops it at an arbitrary instruction.
function interrupt(work, visit, check) {
  for (let round = 0; round < 20; round++) {
    const word = new Int32Array(new SharedArrayBuffer(256));
    const box = { object: undefined };
    const publish = object => {
      box.object = object;
      Atomics.store(word, 0, 1);
    };
    const maker = new Thread(() => work(publish, () => Atomics.load(word, 32)));
    do Atomics.wait(word, 32, 0, 6);
    while (!Atomics.load(word, 0));
    const result = visit(box.object);
    Atomics.store(word, 32, 1);
    check(maker.join(), result);
  }
}
const times = (count, fn) => object => {
  for (let i = 0; i < count; i++) fn(object, i);
};

const cases = {
  pushesAreNotLost() {
    intrude(
      1000,
      () => [],
      (list, i) => list.push(i),
      [times(20, list => list.push(-1)), times(20, list => list.push("text"))],
      (list, steps) => {
        same(list.length, steps + 40);
        list.filter(x => x >= 0).forEach((x, i) => same(x, i));
      },
    );
  },
  lateFieldIsStoredTwice() {
    const made = [];
    together(() =>
      JSON.parse('[{"line":1},{"line":2,"source":"a"},{"line":3,"source":"b","name":"n"}]').forEach(mapping => {
        const copy = { generated: { line: mapping.line } };
        if (mapping.source != null) {
          copy.source = mapping.source;
          if (scale != mapping.line) copy.source = encodeURIComponent("/" + copy.source);
          copy.original = { line: mapping.line };
          if (mapping.name != null) copy.name = mapping.name;
        }
        made.push(copy);
      }),
    );
    same(made.map(copy => copy.source?.at(-1)).join(), ",a,b");
  },
  eachElementIsPoppedOnce() {
    intrude(
      1000,
      () => ({ list: [], sum: 0 }),
      (o, i) => {
        o.list.push(i);
        o.sum += i - o.list.pop();
      },
      [times(20, o => o.list.push(1000))],
      o => same(`${o.list.length} ${o.list.reduce((a, b) => a + b)}`, `20 ${o.sum + 20000}`),
    );
  },
  storesOfOwnerSurviveGrowthAndConversion() {
    intrude(
      1000,
      () => [scale - scale, 0],
      (list, i) => {
        same(list[0], i);
        list[0] = i + 1;
      },
      [times(30, (list, i) => list.push(i < 10 ? i : i < 20 ? i + 0.5 : { i }))],
      (list, steps) => same(`${list[0]} ${list.length}`, `${steps} 32`),
    );
  },
  readersSeeWholeSteps() {
    intrude(
      1000,
      () => [],
      (list, i) => (i % 40 === 39 ? (list.length = 0) : list.push({ at: list.length }, { at: list.length + 1 })),
      [
        times(200, (list, i) => same(list[i & 31]?.at ?? i & 31, i & 31)),
        times(10, (list, i) => {
          const copy = i & 1 ? list.slice() : [...list];
          same(copy.length % 2, 0);
          for (let k = 0; k < copy.length; k++) same(copy[k].at, k);
        }),
      ],
      () => {},
    );
  },
  fieldsAreNotLost() {
    intrude(
      500,
      () => Array.from({ length: 200 }, (_, id) => ({ id })),
      (objects, i) => {
        const o = objects[i % 200];
        o.a = i;
        o.b = "b";
        o.c = o;
        o["computed" + (i % 2)] = 1;
      },
      [
        times(200, (objects, i) => {
          const o = objects[(i * 7) % 200];
          o.x = 1.5;
          o.y = o;
          o["other" + (i % 2)] = 1;
        }),
      ],
      (objects, steps) =>
        objects.forEach((o, i) => {
          same(Object.keys(o).length, i < steps ? 8 : 4);
          same(o.y, o);
          if (i < steps) same(o.a, steps - 1 - ((steps - 1 - i) % 200));
        }),
    );
  },
  frozenObjectsStayAsTheyAre() {
    intrude(
      100,
      () => ({ list: [], seen: 0 }),
      (o, i) => {
        try {
          if (!o.seen) o.list.push(i);
        } catch {}
      },
      [o => (o.seen = Object.freeze(o.list).length + 1)],
      o => same(o.list.length + 1, o.seen),
    );
  },
  entriesAreNotLost() {
    intrude(
      1000,
      () => new Map(),
      (map, i) => {
        map.set(i, i);
        if (i >= 8) same(map.delete(i - 8), true);
      },
      [times(20, (map, i) => map.set(-1 - i, i)), times(50, (map, i) => same(map.get(i) ?? i, i))],
      (map, steps) => same(map.size, Math.min(steps, 8) + 20),
    );
  },
  piecesOfTextAreKeys() {
    const names = [
      "",
      "a",
      "abc",
      "seven_7",
      "größer_als_sechzehn",
      Buffer.alloc(40, "long").toString(),
      Buffer.alloc(60, "longer").toString(),
    ];
    const texts = [" ", "日"].map(first => first + names.join("") + "counter0counter1");
    const cut = [(text, start, end) => text.slice(start, end), (text, start, end) => text.substring(start, end)];
    let provenTable = new Map();
    const visit = who =>
      times(10, (table, i) => {
        const text = `${texts[i & 1]}`;
        let start = 1;
        for (const { length } of names) {
          const end = (start + length) | 0;
          same(provenTable.get(text.slice(start, end)), length);
          same(provenTable.get(text.slice(start, end + 4)), undefined);
          same(table.get(cut[who](text, start, end)), length);
          same(table.has(cut[who](text, start, end)), true);
          same(table.has(cut[who](text, start, end + 4)), false);
          start = end;
        }
        const counter = () => cut[who](text, start + 8 * who, start + 8 * who + 8);
        table.set(counter(), (table.get(counter()) ?? 0) + 1);
      });
    intrude(
      600,
      () => {
        provenTable = new Map();
        for (const name of names) provenTable.set(name, name.length);
        return provenTable;
      },
      (table, i) => {
        table.set("key" + i, i);
        table.delete("key" + (i - 3));
      },
      [visit(0), visit(1)],
      table => same(`${table.get("counter0")} ${table.get("counter1")}`, "10 10"),
    );
  },
  methodsOfAnyReceiver() {
    const opaque = value => Reflect.get({ value }, JSON.parse('"value"'));
    const key = {};
    const own = () => "own";
    const get = (receiver, argument) => receiver.get(argument());
    const has = (receiver, argument) => [receiver.has(argument())][0];
    const slice = (receiver, argument) => String(receiver.slice(argument()));
    const push = (receiver, argument) => receiver.push(argument());
    together(() => {
      for (let i = 0; i < 100; i++) {
        for (const [call, name, made, argument, expected] of [
          [get, "get", new Map([[key, 1]]), key, 1],
          [get, "get", new WeakMap([[key, 2]]), key, 2],
          [get, "get", { get: () => 3 }, key, 3],
          [has, "has", new Map([[key, 1]]), key, true],
          [has, "has", new Set([key]), key, true],
          [has, "has", new WeakSet(), key, false],
          [slice, "slice", [1, 2, i], 1, "2," + i],
          [push, "push", [i], key, 2],
        ]) {
          // The method is the one that was there before the argument was evaluated.
          const receiver = opaque(made);
          const replacesMethod = () => ((receiver[name] = own), argument);
          same(call(receiver, replacesMethod), expected);
          same(call(receiver, replacesMethod), "own");
        }
        const list = opaque([i]);
        same(
          push(list, () => 1),
          2,
        );
        same(list.push(2.5, key), 4);
        same(list.pop(), key);
        same(
          slice(list, () => 1),
          "1,2.5",
        );
        same(
          slice(opaque("text" + i), () => 4),
          String(i),
        );
      }
    });
  },
  storesByNameMeetFreezingAndDeletion() {
    const opaque = value => Reflect.get({ value }, JSON.parse('"value"'));
    const makers = [
      () => ({ stamp: opaque(0) }),
      () => ({ a: 1, stamp: opaque(0) }),
      () => ({ b: 1, c: 1, stamp: opaque(0) }),
      () => ({ d: 1, e: 1, f: 1, stamp: 0 }),
      () => ({ g: 1, h: 1, i: 1, j: 1, stamp: opaque(0) }),
    ];
    let made = 0;
    let stampWhenFrozen;
    intrude(
      3000,
      () => opaque(makers[made++ % makers.length]()),
      (object, i) => {
        try {
          for (let k = 0; k < 16; k++) object.stamp = 16 * i + k;
        } catch {}
      },
      [object => (stampWhenFrozen = Object.freeze(object).stamp)],
      object => same(object.stamp, stampWhenFrozen),
    );
    // A store that has found the slot filled must not fill it again behind a deletion, which has taken the key off the list.
    intrude(
      1500,
      () => opaque(makers[made++ % makers.length]()),
      (object, i) => {
        for (let k = 0; k < 16; k++) object.stamp = i;
      },
      [object => delete object.stamp],
      object => {
        object.stamp = -1;
        same(Object.keys(object).filter(key => key === "stamp").length, 1);
        same(Object.values(object).at(-1), -1);
      },
    );
  },
  tableThatAllReadIsWritten() {
    for (let round = 0; round < 10 * scale; round++) {
      const map = new Map(Array.from({ length: 6 }, (_, i) => ["key" + i, { i }]));
      const keys = [...map.keys()];
      const read = index => {
        for (let i = 0; i < 100000; i++) {
          same(map.get(keys[i % 6]).i, i % 6);
          if (index || i % 3000) continue;
          for (let k = 0; k < 40; k++) map.set(k, k);
          for (let k = 0; k < 40; k++) map.delete(k);
        }
      };
      together(read, read, read);
    }
  },
  storesOfAllSurviveGrowth() {
    for (let round = 0; round < 30 * scale; round++) {
      const wrap = [x => x, x => x + 0.5, x => ({ x })][round % 3];
      const unwrap = [x => x, x => x - 0.5, o => o.x][round % 3];
      const list = Array.from({ length: 64 }, () => wrap(0));
      const word = new Int32Array(new SharedArrayBuffer(4));
      const work = index => {
        Atomics.add(word, 0, 1);
        until(word, 0, 3);
        for (let i = 0; i < 20000; i++) {
          same(unwrap(list[index]), i);
          list[index] = wrap(i + 1);
          if (i < 2000) continue;
          const at = list.push(wrap(-1)) - 1;
          same(unwrap(list[at]), -1);
          list[at] = wrap(at);
          if (round & 1 && i % 5000 === index) same(list.indexOf(null), -1);
          if (round % 5 === 0 && i === 9000 + index) Bun.gc(false);
        }
      };
      together(work, work, work);
      same(list.length, 64 + 3 * 18000);
      for (let i = 64; i < list.length; i++) same(unwrap(list[i]), i);
    }
  },
  loopsGoOnWhileAnotherThreadAppends() {
    const list = Array.from({ length: 3000 }, () => 0);
    const passes = 3000 * scale;
    const work = index => {
      for (let pass = 0; pass < passes; pass++) {
        for (let i = index * 1000; i < index * 1000 + 1000; i++) list[i] = (list[i] + 1) | 0;
        if (!index) list.push(passes);
      }
      let turns = 0;
      while (list.length < 3000 + passes) turns = (turns + list[0]) | 0;
      return turns;
    };
    together(work, work, work);
    for (const x of list) same(x, passes);
  },
  spreadKeepsPushOfOther() {
    interrupt(
      (publish, isVisited) => {
        const row = Array.from({ length: 64 }, (_, i) => i + 0.5);
        const list = [null];
        publish(list);
        let hasSeenPush = false;
        for (let isLast = false; !isLast; list.length = 1) {
          isLast = isVisited();
          list.push(...row);
          hasSeenPush ||= list.length === 66;
        }
        return hasSeenPush;
      },
      list => list.push("text"),
      (hasSeenPush, length) => same(hasSeenPush || length === 66, true),
    );
  },
  concatSeesNoHalfClearedList() {
    for (const clearsFirst of [true, false]) {
      interrupt(
        (publish, isVisited) => {
          const [first, second] = [0, 1].map(() => Array.from({ length: 12 }, (_, i) => i));
          publish(clearsFirst ? first : second);
          let isWhole = true;
          while (!isVisited()) {
            const both = first.concat(second);
            isWhole &&= both[11] === 11 && both[both.length - 1] === 11;
          }
          return isWhole;
        },
        list => (list.length = 0),
        isWhole => same(isWhole, true),
      );
    }
  },
  writerDoesNotWaitForSpreadsOfOthers() {
    const word = new Int32Array(new SharedArrayBuffer(256));
    const lists = [];
    const spread = () => {
      const row = Array.from({ length: 64 }, (_, i) => i + 0.5);
      const list = [null];
      lists.push(list);
      Atomics.add(word, 0, 1);
      while (!Atomics.load(word, 32)) {
        list.length = 1;
        list.push(...row);
      }
    };
    const tables = Array.from({ length: 8 * scale }, () => new Map([[1, 0]]));
    const spreaders = Array.from({ length: 12 }, () => new Thread(spread));
    until(word, 0, spreaders.length);
    const writer = new Thread(() => {
      for (const table of tables) {
        // The reads open the table to all threads, and the write has to close it.
        for (let i = 0; i < 5000; i++) same(table.get(i), i === 1 ? 0 : undefined);
        table.set(1, 1);
      }
      const wasStopped = Atomics.exchange(word, 32, 1);
      Atomics.notify(word, 32);
      return wasStopped ? "writes after the spreads" : "writes during the spreads";
    });
    Atomics.wait(word, 32, 0, 20_000);
    Atomics.store(word, 32, 1);
    for (const spreader of spreaders) spreader.join();
    same(writer.join(), "writes during the spreads");
    for (const list of lists) list.pop();
  },
};

for (const name of process.argv[2] && process.argv[2] !== "all" ? [process.argv[2]] : Object.keys(cases)) {
  cases[name]();
  console.log(name);
}
