// Lists of arguments, spread, iterators and calls of built-in methods on what threads share.
// Argument: the case. A race prints its name if it has passed. A table prints answers, which have to be those of the interpreter.
const hidden = value => new WeakRef([value]).deref()[process.argv.length ? 0 : "x"];
const opaque = hidden(value => value);
const range = length => Array.from({ length }, (_, i) => i);

function check(holds, what) {
  if (!holds) throw new Error(String(what));
}

function race(...steps) {
  const box = { isDone: false };
  const repeat = step => {
    try {
      for (let i = 0, end = performance.now() + 600; !box.isDone && (i & 15 || performance.now() < end); i++) step(i);
    } finally {
      box.isDone = true;
    }
  };
  for (const thread of steps.map(step => new Thread(repeat, step))) thread.join();
}

// In each round, all steps begin at the same time on one new subject.
function inRounds(make, verify, ...steps) {
  const box = { subject: undefined, results: steps.map(() => undefined), isDone: false };
  const arrived = new Int32Array(new SharedArrayBuffer(4));
  const end = performance.now() + 600;
  function run(number) {
    let expected = 0;
    const meet = () => {
      expected += steps.length;
      Atomics.add(arrived, 0, 1);
      while (Atomics.load(arrived, 0) < expected) if (box.isDone) return false;
      return true;
    };
    try {
      for (let round = 0; number || !round || performance.now() < end; round++) {
        if (!number) box.subject = make(round);
        if (!meet()) return;
        box.results[number] = steps[number](box.subject, round);
        if (!meet()) return;
        if (!number) verify(box.subject, box.results, round);
      }
    } finally {
      box.isDone = true;
    }
  }
  for (const thread of steps.map((_, number) => new Thread(run, number))) thread.join();
}

function show(value) {
  if (Array.isArray(value)) {
    const shown = range(Math.min(value.length, 12)).map(i => (i in value ? show(value[i]) : "hole"));
    return `[${shown};${value.length > 12 ? value.length + show(value[value.length - 1]) : ""}]`;
  }
  if (Object(value) !== value)
    return typeof value === "string" ? `"${value}"` : Object.is(value, -0) ? "-0" : String(value);
  return typeof value === "function" ? "function" : `{${Object.keys(value).map(key => key + ":" + show(value[key]))}}`;
}

// Each use meets each subject: new, after a collection has dropped its tag, and made by another thread.
function table(makers, uses) {
  [makers, uses] = hidden([makers, uses]);
  const makeAll = () => uses.map(() => makers.map(make => make()));
  const useAll = subjects =>
    uses.map((use, row) =>
      subjects[row].map(subject => {
        try {
          return show(use(subject));
        } catch (error) {
          return error.name;
        }
      }),
    );
  const foreign = makeAll();
  const [first, ...others] = new Thread(() => {
    const old = makeAll();
    Bun.gc(true);
    return [useAll(makeAll()), useAll(makeAll()), useAll(old), useAll(foreign)];
  }).join();
  for (const other of others)
    first.forEach((row, i) => check(`${row}` === `${other[i]}`, `${i}: ${row} != ${other[i]}`));
  console.log(first.map((row, i) => i + " " + row.join(" ")).join("\n"));
}

const after = (subject, change) => (change(subject), subject);
const all = hidden((...values) => values);
const All = hidden(
  class {
    constructor(...values) {
      this.values = values;
    }
  },
);

const iterables = [
  ...[0, 1, 3, 4, 5, 40, 300].flatMap(length => [
    () => range(length),
    () => range(length).map(i => i + 0.5),
    () => range(length).map(String),
  ]),
  () => [1, 2, 3],
  () => [1, , 3],
  () => [1.5, , 3, -0, , 6],
  () => ["a", , "c", , , "f"],
  () => new Array(2),
  () => new Array(7),
  () => after(range(9), list => list.shift()),
  () => Object.freeze(range(6)),
  () => Object.defineProperty(range(6), 1, { get: () => "getter" }),
  () => Object.setPrototypeOf([1, , 3], ["x", "inherited"]),
  () => after(range(3), list => (list[Symbol.iterator] = () => "own"[Symbol.iterator]())),
  () => new Uint8Array(range(5)),
  () => new Float64Array(0),
  () => new BigInt64Array(2),
  () => new Set(),
  () => new Set(range(3)),
  () => new Set(["a", 1.5, null, undefined, true, 2 ** 40]),
  () => after(new Set(range(30)), set => [0, 1, 7, 29].forEach(i => set.delete(i))),
  () => after(new Set(range(30)), set => set.clear()),
  () => new Map(),
  () => new Map(range(20).map(i => ["k" + i, "v" + i])),
  () => after(new Map(range(5).map(i => [i, i + 0.5])), map => map.delete(2)),
  () => "text",
  () => ({ length: 2, 0: "a" }),
  () => undefined,
  () => 7,
];

function collect(iterable, visit) {
  const values = [];
  for (const value of iterable) {
    values.push(value);
    visit?.(values.length);
  }
  return values;
}

function useInRace(makers, change, ...uses) {
  const box = { subject: makers[0]() };
  const use = i => {
    const values = uses[i % uses.length](box.subject);
    for (let k = 0; k < values.length; k++) check(values[k] !== undefined && values[k] === values[0], values);
  };
  race(i => (i & 255 ? change(box.subject, i) : (box.subject = makers[(i >> 8) % makers.length]())), use, use);
}

function useListInRace(lengths, ...uses) {
  const makers = lengths.map(length => () => range(length).fill(0));
  useInRace(makers, (list, i) => list.fill(i & 128 ? "s" + i : i & 64 ? i + 0.5 : i), ...uses);
}

function shareIterator(make) {
  const drain = iterator => collect(opaque(iterator));
  const verify = (_, parts) =>
    check(parts.flat().length === 500 && new Set(parts.flat()).size === 500, parts.flat().length);
  inRounds(() => make(range(500)), verify, drain, drain);
}

function forEachOfMany(make, verify, ...steps) {
  inRounds(
    () => range(64).map(make),
    (objects, results) => objects.forEach((object, i) => verify(object, ...results.map(result => result[i]))),
    ...steps.map(step => objects => objects.map(step)),
  );
}

const cases = {
  tableOfSpreads() {
    table(iterables, [
      x => opaque(all(...x)),
      x => {
        "use strict";
        return all(...x);
      },
      x => opaque(all("first", ...x)),
      x => opaque(all(1, 2, 3, ...x)),
      x => opaque(all(...x, "last")),
      x => (Array.isArray(x) ? [all(...x), all(0, ...x), [...x]] : 0),
      x => opaque(all.apply(null, x)),
      x => Reflect.apply(all, null, x),
      x => opaque(opaque(Array.of)(...x)),
      x => opaque(opaque(5)(...x)),
      x => new All(...x),
      x => Reflect.construct(All, x),
      x => Math.max(...x),
      x => [...x],
      x => [0, ...x, 0.5, ...x],
      x => [...x.values()],
      x => Array.from(x),
      x => after([1], list => list.push(...x)),
      x => (Array.isArray(x) ? [x.push(...x), x] : 0),
      ([a]) => [a],
      ([a, b, c, d, e, f]) => [a, b, c, d, e, f],
      ([, ...rest]) => rest,
    ]);
  },

  tableOfIterators() {
    table(iterables, [
      x => collect(x),
      ...["keys", "values", "entries"].flatMap(kind => [
        x => collect(x[kind]()),
        x => {
          const iterator = opaque(x[kind]());
          const steps = [iterator.next(), collect(iterator)];
          x.add?.("late") ?? x.push?.("late");
          return [steps, iterator.next(), collect(iterator)];
        },
      ]),
      x => collect(after(x.values(), () => x.add?.("early") ?? x.push("early"))),
      x =>
        collect(x.values(), count => count < 20 && (x.add?.("n" + count) ?? x.push?.(count) ?? x.set("n" + count, 1))),
      x => collect(x.values(), count => x.delete?.(count) ?? x.pop()),
      x => collect(x.values(), () => x.buffer?.transfer() ?? x.clear()),
      x => after([], seen => x.forEach((value, key) => seen.push([value, key]))),
      x => [[1, 1, "k3", 1.5, -0, "a", null, {}].map(key => x.delete(key)), x.size, [...x]],
      x => [[...x.keys()].map(key => x.delete(key)), x.size, [...x]],
    ]);
  },

  tableOfMethods() {
    const patterns = new WeakSet();
    const isNew = pattern => [!patterns.has(pattern), patterns.add(pattern) && pattern.lastIndex++];
    const makers = [
      () => " a-b-A ",
      () => opaque("Ā-a-") + opaque("a rope that is long enough"),
      () => new String("a-b"),
      () => ["b", "a", 3],
      () => after([3, 1, 2], list => (list.join = list.concat = () => "own")),
      () => Object.freeze([2, 1]),
      () => /a(.)/g,
      () => after(/a/, pattern => (pattern.exec = () => null)),
      () => new Date(1e12),
      () => new Uint8Array([1, 2, 3]),
      () => new DataView(new ArrayBuffer(4)),
      () => new Map([["a", 1]]),
      () => ({ replace: isNew, split: isNew, match: isNew, test: all, trim: all }),
      () => ({ plain: 1 }),
      () => all,
      () => null,
      () => 5,
    ];
    table(makers, [
      x => [x.replace(/a/g, "$&$&"), x.replace(/a/g, match => match + 1), x.replace(/-/, { toString: () => "+" })],
      x => {
        "use strict";
        return x.replace(/a/gi, "");
      },
      x => [x.split(/-/), x.split(/(-)/, 2), x.match(/a/g), x.match(/-(.)/)],
      x => [x.trim(), x.toUpperCase(), x.toLowerCase(), x.substr(1, 2), x.split("-"), x.repeat(2), x.padStart(9)],
      x => [x.test("xab"), x.lastIndex, x.exec("ab-ac"), x.exec(5), x.test()],
      x => [x.test(((x.exec = () => ({})), "z"))],
      x => [x.indexOf("a"), x.includes(3), x.lastIndexOf("a"), x.at(-1), x.concat(x), x.concat("s", 1), x.join("+")],
      x => [x.join(((x.join = null), "+"))],
      x => [
        x.shift(),
        x.unshift(0.5),
        x.splice(1, 1, "s"),
        x.reverse(),
        x.sort(),
        x.sort((a, b) => (a < b) - (a > b)),
        x.fill(1, 2),
      ],
      x => [x.unshift(Object.freeze(x).length)],
      x => [x.getTime(), x.getUTCFullYear(), x.getUTCDay()],
      x => [x.subarray(1), x.set([9], 1), x],
      x => [x.setUint16(1, 258), x.getUint32(0), x.getUint8(1), x.getUint8(9)],
      x => [x.setUint16(1, 258), x.getUint32(0, true)],
      x => [x.get("a"), x.clear(), x.has("a")],
      x => [x.bind(null, 1)(2)],
      x =>
        typeof x === "function" ||
        x instanceof Date || [x.toString(), opaque(!x).toString(), opaque(-0).toString(), opaque(2n).toString()],
      x => typeof x === "function" || [Object.isFrozen(x), Object.isExtensible(x), Object.isFrozen(Object.freeze(x))],
      x => x.plain && [Object.setPrototypeOf(x, All.prototype) instanceof All, Object.setPrototypeOf(x, null).toString],
      x => x.plain && Object.setPrototypeOf(Object.preventExtensions(x), All.prototype),
    ]);
  },

  tableOfAssignments() {
    class Point {
      x = 0;
      y = 0;
    }
    const texts = [
      "{}",
      '{"x":1}',
      '{"y":1,"x":"s"}',
      '{"x":1,"p":2,"q":3,"y":4}',
      '{"p":1,"x":2,"q":3}',
      '{"1":1,"x":2}',
    ];
    const makers = [
      ...texts.map(text => () => JSON.parse(text)),
      () => ({ x: 1.5, late: "l", p: null, y: undefined }),
      () => after({ x: 1 }, object => (object[opaque("extra")] = 2)),
      () => ({
        x: 1,
        get y() {
          return 2;
        },
      }),
      () => new Point(),
      () => "st",
      () => null,
    ];
    table(makers, [
      x => Object.assign({}, x, { z: 1 }, x),
      x => Object.assign({ y: opaque(0), d: 2 }, x),
      x => Object.assign(opaque({ y: 0, d: 2 }), x),
      x => Object.assign(opaque(new Point()), x),
      x => Object.assign(Object.assign(opaque(new Point()), JSON.parse('{"q":0}')), x),
      x =>
        Object.assign(
          after(new Point(), point => x === "st" && (point.late = 1)),
          x,
        ),
      x => Object.assign(Object.freeze(new Point()), x),
      x => Object.assign(x, x, new Point()),
      x => Object.assign(Object.create(null), new Point(), x, { y: 7 }),
      x => ({ x: 0, y: "default", ...x }),
      x =>
        new Map([
          ["k", x],
          [x, 1],
          ["k", 2.5],
        ]).size + show([...new Map(Object.entries(x))]),
    ]);
  },

  restrictedObjectsRefuse() {
    const uses = hidden([
      [
        () => range(6),
        x => opaque(all(...x)),
        x => opaque(all(0, ...x)),
        x => all.apply(null, x),
        x => Reflect.construct(All, x),
      ],
      [
        () => range(6),
        x => [...x],
        ([a, b, c, d, e]) => e,
        x => collect([].values.call(x)),
        x => [x.join("")],
        x => [x.shift()],
      ],
      [() => new Set([1]), x => [...x], ([a]) => a, x => [x.delete(1)], x => [x.clear()]],
      [() => new Date(0), x => [x.getTime()]],
      [() => /a/, x => [x.test("a")]],
      [() => ({ a: 1 }), x => Object.isFrozen(x), x => Object.freeze(x), x => Object.setPrototypeOf(x, null)],
    ]);
    for (const [make, ...row] of uses) {
      for (const use of row) {
        const subject = after(make(), Thread.restrict);
        const name = new Thread(() => {
          use(make());
          try {
            use(subject);
          } catch (error) {
            return error.name;
          }
        }).join();
        check(name === "ConcurrentAccessError", `${make}: ${row.indexOf(use)}: ${name}`);
      }
    }
  },

  overflowLetsGoOfList() {
    // A list that is used often gets a tag, and is then not locked.
    const lists = hidden(range(2000).map(() => new Array(60).fill(0)));
    const next = hidden(depth => lists[depth % lists.length]);
    let depth = 0;
    const recursions = hidden([
      () => 1 + recursions[0](...next(depth++)),
      () => 1 + recursions[1](0, ...next(depth++)),
    ]);
    for (const recurse of recursions) {
      const overflow = () => {
        try {
          recurse();
        } catch (error) {
          return error.name;
        }
      };
      check(new Thread(overflow).join() === "RangeError", "no overflow");
      for (const list of lists) list.reverse();
    }
  },

  callTakesListAtOneMoment: () => useListInRace([4, 60], list => opaque(all(...list))),
  callWithWordsTakesListAtOneMoment: () => useListInRace([3, 60], list => all(0, ...list).slice(1)),
  constructionTakesListAtOneMoment: () => useListInRace([3], list => Reflect.construct(All, list).values),
  spreadTakesListAtOneMoment: () =>
    useListInRace(
      [4, 24],
      list => [...list],
      list => Array.from(list),
    ),
  destructuringSeesNoHalfConvertedList() {
    useListInRace([8, 60], ([a, b, c, d, e, f, g, h]) =>
      [a, b, c, d, e, f, g, h].map(value => (/^s?\d+(\.5)?$/.test(value) ? 1 : undefined)),
    );
  },

  spreadTakesSetAtOneMoment() {
    const set = hidden(new Set(range(8)));
    const read = () => {
      const members = [...set];
      check(members.length >= 8 && members.every((member, k) => member === members[0] + k), members);
    };
    race(i => set.add(i + 8).delete(i), read, read);
  },

  pushOfSpreadLosesNothing() {
    const parts = hidden(["a", "b", "c"]);
    let list = ["-"];
    const push = () => {
      for (let i = 0; i < 300; i++) list.push(...parts);
    };
    inRounds(
      () => void (list = ["-"]),
      () => check(list.join("") === "-" + "abc".repeat(600), list.length),
      push,
      push,
    );
  },

  arrayIteratorGivesEachOnce: () => shareIterator(list => list.values()),
  viewIteratorGivesEachOnce: () => shareIterator(list => new Int32Array(list).values()),
  setIteratorGivesEachOnce: () => shareIterator(list => new Set(list).values()),
  mapIteratorGivesEachOnce: () => shareIterator(list => new Map(list.entries()).values()),

  walkDoesNotEndWhereTableGrows() {
    const members = range(10).map(number => ({ number }));
    const box = { set: new Set(members) };
    const walk = i => {
      let count = 0;
      if (i & 1) for (const member of opaque(box.set.values())) check(member.number === count++, count);
      else box.set.forEach(member => check(member.number === count++, count));
      check(count >= 4, "the walk has ended in front of an entry");
    };
    const grow = () => {
      const set = new Set();
      for (let k = 0; k < 4; k++) set.add(members[k]);
      set.forEach(opaque);
      box.set = set;
      // A thread whose cells are taken too often locks them.
      for (const end = performance.now() + 2; performance.now() < end;);
      for (let k = 4; k < 10; k++) set.add(members[k]);
    };
    race(grow, walk, walk);
  },

  firstWalkKeepsTableFromCompacting() {
    for (const walk of hidden([
      (set, visit) => set.forEach(visit),
      (set, visit) => collect(opaque(set.values()), visit),
    ])) {
      const set = hidden(new Set(range(40)));
      const churn = () => {
        for (let i = 0; i < 15; i++) set.delete(i);
        for (let i = 100; i < 300; i++) set.add(i).delete(i);
      };
      let count = 0;
      walk(set, () => ++count === 20 && new Thread(churn).join());
      check(count === 40, count);
    }
  },

  keyIsDeletedOnce() {
    const keys = range(300);
    const remove = map => keys.filter(key => map.delete(key)).length;
    inRounds(
      () => new Map(range(600).entries()),
      (map, [one, other]) => check(one + other === 300 && map.size === 300, [one, other, map.size]),
      remove,
      remove,
    );
  },

  freezingKeepsAddedProperty() {
    forEachOfMany(
      () => opaque({ frozenSoon: 1 }),
      (object, count, isAdded) =>
        check(Object.isFrozen(object) && count === 1 + isAdded && "added" in object === isAdded, [count, isAdded]),
      object => Object.keys(Object.freeze(object)).length,
      object => Reflect.set(object, opaque("added"), 1),
    );
  },

  newPrototypeKeepsAddedProperty() {
    const prototype = hidden({ inherited: 1 });
    forEachOfMany(
      () => opaque({ linkedSoon: 1 }),
      object => check(object.inherited === 1 && object[opaque("added")] === 1, show(object)),
      object => Object.setPrototypeOf(object, prototype),
      object => (object[opaque("added")] = 1),
    );
  },

  privateStoreSurvivesGrowth() {
    class Counter extends hidden(Map) {
      #count = 0;
      increment() {
        return ++this.#count;
      }
    }
    // The next property needs new storage.
    const make = () => Object.assign(new Counter(), { a: 0, b: 0 });
    make().increment();
    inRounds(
      make,
      counter => check(counter.increment() === 201, "a store is lost"),
      counter => {
        for (let i = 0; i < 200; i++) counter.increment();
      },
      counter => (counter.d = 1),
    );
  },
};

cases[process.argv[2]]();
console.log(process.argv[2]);
