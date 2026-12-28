// Lists of arguments, spread, iterators, proxies, private names and calls of built-in methods on what threads share.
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

function attempt(action) {
  try {
    return action();
  } catch (error) {
    return error.name;
  }
}

class Stamp extends hidden(function (object) {
  return object;
}) {
  #a;
  #b = 2;
  #c = 3;
  #d = 4;
  #e = 5;
  #f = 6;
  constructor(object, value) {
    super(object);
    this.#a = value;
  }
  static has = object => #a in object;
  static read = object => [object.#a, object.#b, object.#c, object.#d, object.#e, object.#f];
}

// Contexts are tracked from the first one on, so each of these takes a process.
async function loopKeepsItsContext(generate) {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const storage = new AsyncLocalStorage();
  const generator = new Thread(() => generate(() => storage.enterWith("of the body"))).join();
  await new Promise(setImmediate);
  for await (const _ of generator) check(!storage.getStore(), storage.getStore());
}

async function besideThread(step, startRound) {
  const box = { isDone: false };
  const other = new Thread(async () => {
    for (let i = 0; !box.isDone; i++) {
      await void step(i);
      // What the main thread settles arrives in a task.
      if (!(i & 255)) await new Promise(setImmediate);
    }
  });
  try {
    for (let round = 0, end = performance.now() + 600; performance.now() < end; round++) {
      let isOver = false;
      startRound(round).then(() => (isOver = true));
      while (!isOver) await new Promise(setImmediate);
    }
  } finally {
    box.isDone = true;
  }
  await other.asyncJoin();
}

function drainTogether(generate) {
  const box = { takeOne: undefined };
  return besideThread(
    () => box.takeOne && Atomics.exchange(box, "takeOne", undefined)(),
    async round => {
      const length = 3 + (round % 16);
      const generator = generate(length);
      const { promise, resolve } = Promise.withResolvers();
      let sum = 0;
      for await (const item of generator) {
        sum += item;
        if (item === 2) box.takeOne = () => generator.next().then(resolve);
      }
      check(sum + ((await promise).value ?? 0) === (length * (length - 1)) / 2, "an item is lost or came twice");
    },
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

  getterThrowsLateInList() {
    const list = Object.defineProperty(hidden(range(60)), 50, { get: () => check(false, "from the getter") });
    let message;
    try {
      opaque(Reflect.construct)(All, list);
    } catch (error) {
      message = error.message;
    }
    check(message === "from the getter", message);
  },

  callTakesListAtOneMoment: () => useListInRace([4, 60], list => opaque(all(...list))),
  callWithWordsTakesListAtOneMoment: () => useListInRace([3, 60], list => all(0, ...list).slice(1)),
  constructionTakesListAtOneMoment: () => useListInRace([3], list => Reflect.construct(All, list).values),
  nativeConstructionTakesListAtOneMoment() {
    const construct = opaque(Reflect.construct);
    useListInRace([3, 60], list => construct(All, list).values);
  },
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

  spreadBehindNumbersTakesNoObjectForOne() {
    const object = {};
    const source = hidden([object, ...range(400)]);
    source[0] = 0;
    const heads = hidden([[0.5], [1]]);
    const spread = i => {
      const last = opaque([...heads[i & 1], ...source]).at(-1);
      check(last === 7 || last === 399 || last === object, last);
    };
    race(i => void (source[400] = i & 1 ? 7 : object), spread, spread);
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

  tableOfSecondFreezes() {
    const makers = [() => ({ a: 1 }), () => JSON.parse('{"a":1}'), () => JSON.parse('{"0":1}'), () => range(2), Array];
    const freezeAfter = first => subject => Object.getOwnPropertyDescriptors(Object.freeze(first(subject)));
    table(
      makers,
      [Object.freeze, Object.seal, Object.preventExtensions].map(first => x => JSON.stringify(freezeAfter(first)(x))),
    );
    for (const make of makers) {
      const subject = Object.freeze(Thread.restrict(opaque(make())));
      console.log(new Thread(() => attempt(() => typeof Object.freeze(subject))).join());
    }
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

  tableOfProxies() {
    const log = hidden([]);
    const logs = (trap, answer) => ({ [trap]: (...list) => (log.push(trap, list[1]), answer(...list)) });
    class Forwards {
      get(target, key, receiver) {
        return Reflect.get(target, key, receiver);
      }
      set(target, key, value, receiver) {
        return (log.push(key), Reflect.set(target, key, value, receiver));
      }
      has(target, key) {
        return Reflect.has(target, key);
      }
    }
    class Accessors {
      kept = 1;
      get a() {
        return this.kept;
      }
      set a(value) {
        this.kept = value;
      }
    }
    const targets = [
      () => ({ a: 1, b: 2 }),
      () => JSON.parse('{"a":1,"0":2}'),
      () => after({ b: 1 }, object => (object[opaque("a")] = 2)),
      () => after(JSON.parse('{"c":1,"a":1,"b":2}'), object => delete object.c),
      () => Object.freeze({ a: 1, b: 2 }),
      () => Object.preventExtensions({ b: 2 }),
      () => Object.defineProperty({ c: 1 }, opaque("a"), { value: 1 }),
      () => Object.create({ a: 1 }),
      () => new Accessors(),
      () => [1, , 3],
      () => [0.5],
      () => Object.freeze([1]),
      () => new Uint8Array(2),
      () => new Map(),
      () => function (a) {},
      () => new Proxy({ a: 1 }, new Forwards()),
    ];
    const handlers = [
      () => ({}),
      () => new Forwards(),
      () => ({ ...logs("get", () => 7), ...logs("set", () => true), ...logs("has", () => false) }),
      () => ({ get: null, set: () => false, has: () => 1 }),
      () => ({ get: 1, set: {}, has: "" }),
      () => ({ get: Reflect.get, set: Reflect.set, has: Reflect.has }),
      () => Object.assign(new Forwards(), logs("defineProperty", Reflect.defineProperty)),
      () => ({
        get get() {
          throw new RangeError();
        },
        set() {
          throw new URIError();
        },
        get has() {
          log.push("has");
        },
      }),
      () =>
        new Proxy(
          {},
          logs("get", () => undefined),
        ),
    ];
    const symbol = Symbol("key");
    const uses = [
      p => p.a,
      p => p.missing,
      p => p.length,
      p => p.size,
      p => p[0],
      p => p[opaque(1)],
      p => p[opaque(-1)],
      p => p[opaque("a")],
      p => p[opaque("0")],
      p => p[symbol],
      p => "a" in p,
      p => opaque("length") in p,
      p => opaque(0) in p,
      p => opaque(1) in p,
      p => Object.hasOwn(p, "a"),
      p => ((p.a = [5]), p.a),
      p => ((p.added = 5), p.added),
      p => ((p.length = 0), p[0]),
      p => ((p[opaque("a")] = 5), p.a),
      p => ((p[opaque(0)] = 5), p[0]),
      p => ((p[symbol] = 5), p[symbol]),
      p => Reflect.get(p, opaque("a"), { kept: 9 }),
      p => Reflect.get(p, opaque("length"), 1),
      p => Reflect.get(p, opaque(1), p),
      p => Reflect.get(p, opaque("0"), p),
      p => [Reflect.set(p, opaque("a"), [6]), p.a],
      p => [Reflect.set(p, opaque("added"), 6), p.added],
      p => [Reflect.set(p, opaque(0), 6), p[0]],
      p => [after({}, other => Reflect.set(p, opaque("a"), 6, other)), p.a],
      p => Reflect.set(p, opaque("a"), 6, 1),
    ];
    table(
      [
        ...targets,
        ...targets.flatMap(target => handlers.map(handler => () => new Proxy(target(), handler()))),
        () => after(Proxy.revocable({}, {}), pair => pair.revoke()).proxy,
        () => "text",
        () => null,
      ],
      uses.map(use => subject => ((log.length = 0), [use(subject), use(subject), log])),
    );
  },

  restrictedProxiesRefuse() {
    const uses = hidden([
      p => p.a,
      p => p[opaque(0)],
      p => "a" in p,
      p => (p.a = 2),
      p => (p[opaque(0)] = 2),
      p => Reflect.get(p, opaque("a"), 1),
      p => Reflect.get(p, opaque(0), 1),
      p => Reflect.set(p, opaque("a"), 2),
    ]);
    const target = () => Object.assign([1], { a: 1 });
    const handler = () => ({ get: () => 1, set: () => true, has: () => true });
    const makeAll = restrict => [
      after(target(), restrict),
      after(new Proxy(target(), handler()), restrict),
      new Proxy(target(), after(handler(), restrict)),
      new Proxy(after(target(), restrict), {}),
    ];
    const subjects = makeAll(object => Thread.restrict(object));
    new Thread(() => {
      for (let i = 0; i < 50; i++) {
        for (const use of uses) {
          makeAll(opaque).forEach(use);
          for (const subject of subjects)
            check(attempt(() => use(subject)) === "ConcurrentAccessError", uses.indexOf(use));
        }
      }
    }).join();
  },

  trapIsReadFromChangingHandler() {
    const handler = JSON.parse("{}");
    const proxy = opaque(new Proxy({ a: 1 }, handler));
    const traps = hidden([() => 2, () => 3]);
    race(
      () => {
        for (let i = 0; i < 100; i++) check(proxy.a !== 3, "another property was called as the trap");
      },
      () => {
        // Both get the same offset.
        handler[opaque("get")] = traps[0];
        delete handler[opaque("get")];
        handler[opaque("other")] = traps[1];
        delete handler[opaque("other")];
      },
    );
  },

  reflectSetTellsWhetherItStored() {
    const handler = {};
    inRounds(
      round => (round & 1 ? { storedUntilFrozen: 0 } : JSON.parse('{"storedUntilFrozen":0}')),
      (object, [last, frozen]) => check(last === frozen && object.storedUntilFrozen === last, [last, frozen]),
      (object, round) => {
        const receiver = round & 2 ? object : new Proxy(object, handler);
        let last = 0;
        while (last < 1000 && Reflect.set(object, opaque("storedUntilFrozen"), last + 1, receiver)) last++;
        return last;
      },
      object => Object.freeze(object).storedUntilFrozen,
    );
  },

  tableOfPrivateNames() {
    table(
      [
        () => ({}),
        () => ({ a: 1 }),
        () => JSON.parse('{"a":1}'),
        () => after({}, object => (object[opaque("x")] = 1)),
        () => [1],
        () => [],
        () => new Map(),
        () => new Error(),
        () => () => {},
        () => new Uint8Array(1),
        () => new Proxy({}, {}),
        () => Object.freeze({ a: 1 }),
      ],
      [
        object => [Stamp.has(object), Stamp.read(new Stamp(object, [1])), Stamp.has(object), Object.keys(object)],
        object => [attempt(() => new Stamp(new Stamp(object, 1), 2)), Stamp.read(object)],
        object => Stamp.read(after(new Stamp(object, 1), () => (object.added = 2))),
      ],
    );
  },

  privateNameIsDefinedOnce() {
    const makers = hidden([() => new Map(), () => ({ stampedSoon: 1 }), () => JSON.parse("{}")]);
    const stamp = number => object => attempt(() => new Stamp(object, number)) === object;
    inRounds(
      round => makers[round % 3](),
      (object, won) => check(won[0] !== won[1] && Stamp.read(object)[0] === won.indexOf(true) && object.added, won),
      stamp(0),
      stamp(1),
      object => (object[opaque("added")] = 1),
    );
  },

  privateNameKeepsAddedProperty() {
    const makers = hidden([() => new Map(), () => JSON.parse("{}"), () => ({ stampedSoon: 1 })]);
    const box = { newest: {} };
    let previous = { extra: 0 };
    race(
      i =>
        check(
          `${Stamp.read(new Stamp((box.newest = makers[i % 3]()), 1))}` === "1,2,3,4,5,6",
          "a private field is lost",
        ),
      () => {
        const object = box.newest;
        object[opaque("extra")] = 0;
        check(previous.extra === 0, "a property is lost");
        previous = object;
      },
    );
  },

  privateSlotKeepsAddedProperty() {
    const box = { newest: {} };
    class Publishes {
      constructor() {
        box.newest = this;
      }
    }
    class Late extends hidden(Publishes) {
      #a = 1;
      #b = 2;
      #c = 3;
      #d = 4;
      #e = 5;
      #f = 6;
      sum() {
        return this.#a + this.#b + this.#c + this.#d + this.#e + this.#f;
      }
    }
    let previous = { extra: 1 };
    race(
      () => check(new Late().sum() === 21, "a private field is lost"),
      () => {
        const object = box.newest;
        object[opaque("extra")] = 1;
        check(`${Object.keys(previous)}` === "extra", "a property is lost");
        previous = object;
      },
    );
  },

  tableOfMaps() {
    const pairs = (length, key) => range(length).map(i => [key(i), i & 1 ? { i } : i]);
    const thin = (collection, keeps) =>
      after(collection, () => [...collection.keys()].forEach((key, i) => keeps(i) || collection.delete(key)));
    const walks = [
      collection =>
        after([], seen => {
          for (const entry of collection) seen.push(entry);
        }),
      collection => after([], seen => collection.forEach((_, key) => seen.push(key))),
      collection =>
        after([], seen => {
          for (const key of opaque(collection.keys())) seen.push(key);
        }),
    ];
    table(
      [
        () => [],
        () => pairs(3, String),
        () => pairs(40, i => String(i % 33)),
        () => pairs(40, i => i),
        () => pairs(17, i => i / 2),
        () => [
          [-0, -0],
          [NaN, 1.5],
        ],
        () => [["a"], ["b", 1, 2]],
        () => [[, 1]],
        () => [["a", 1], , ["b", 2]],
        () => [["a", 1], "bc"],
        () => [1],
        () => [{ 0: "a", 1: 2 }],
        () => Object.freeze([Object.freeze(["a", 1])]),
        () => [[opaque("a").repeat(20) + opaque("b"), 1]],
      ],
      [
        list => [...new Map(list)],
        list => [new Map(list).get("1"), new Map(list).get(1)],
        ...[i => i % 3, i => i > 9, i => i < 30].flatMap(keeps =>
          walks.flatMap(walk => [list => walk(thin(new Map(list), keeps)), list => walk(thin(new Set(list), keeps))]),
        ),
      ],
    );
  },

  mapReadsEachPairOnce() {
    const list = hidden(range(30).map(i => [String(i), "text"]));
    const pair = list[0];
    race(
      () => {
        const [[key, value]] = new Map(list);
        check((key === "0" || key === 0.5) && (value === "text" || value === 1.5), "a word was read twice");
      },
      i => {
        pair[0] = i & 1 ? "0" : 0.5;
        pair[1] = i & 2 ? "text" : 1.5;
      },
    );
  },

  walkPassesOnlyOverDeletedEntries() {
    const pairs = range(32).map(key => [key, key]);
    const box = { newest: new Map(pairs) };
    const isKept = key => key % 4 === 3;
    race(
      () => {
        const map = (box.newest = new Map(pairs));
        for (let key = 0; key < 32; key++) if (!isKept(key)) (map.delete(key), map.set(key + 0.5, key));
      },
      i => {
        let kept = 0;
        if (i & 1) for (const [key] of box.newest) kept += isKept(key);
        else for (const key of opaque(box.newest.keys())) kept += isKept(key);
        check(kept === 8, kept);
      },
    );
  },

  // Generators that follow random scripts, beside a chain of jobs that shows in which turn each thing happens.
  async tableOfAsyncSteps() {
    let seed = 1;
    const random = limit => ((seed = (seed * 48271) % 2147483647) >> 4) % limit;
    const log = [];
    const later = value =>
      Promise.resolve()
        .then()
        .then(() => value);
    const values = hidden([
      () => 1,
      () => 2,
      () => ({}),
      () => Promise.resolve(3),
      () => later(4),
      () => ({ then: resolve => resolve(5) }),
    ]);
    const value = () => values[random(values.length)]();
    const tick = count => count && queueMicrotask(() => (log.push("."), tick(count - 1)));
    function* syncSource() {
      try {
        for (let count = random(4); count--;)
          (random(5) || tick(3), yield random(12) ? value() : Promise.reject("rejected"));
        if (!random(8)) throw "thrown";
      } finally {
        log.push("closed");
      }
    }
    async function* follow(self, depth) {
      for (let count = random(6); count--;) {
        const step = random(14);
        log.push("s" + step);
        if (step === 0) await value();
        else if (step === 1) await 0;
        else if (step === 2) tick(random(5));
        else if (step === 3)
          self.generator.next().then(
            result => log.push(show(result)),
            error => log.push(error),
          );
        else if (step === 4 && depth) yield* source(depth - 1);
        else if (step === 5 && depth) for await (const inner of source(depth - 1)) yield inner;
        else if (step === 6 && !random(3)) throw "thrown";
        else if (step === 7 && !random(3)) return value();
        else yield value();
      }
    }
    const box = {};
    const source = depth =>
      (box.source = random(4) ? after({}, self => (self.generator = follow(self, depth))).generator : syncSource());
    await new Thread(async () => {
      for (let round = 0; round < 1500; round++) {
        try {
          if (round % 4) {
            for await (const item of source(2)) if ((log.push(show(item)), !random(10))) break;
          } else {
            const self = (box.source = {}),
              generator = (self.generator = follow(self, 2));
            for (let count = 4; count--;) log.push(show(await generator.next()));
          }
        } catch (error) {
          log.push(error);
        }
        log.push("\n" + round);
        for (let turn = random(2) * 20; turn--;) await 0;
      }
    }).asyncJoin();
    console.log(log.join(" "));
  },

  asyncGeneratorGivesEachOnce: () =>
    drainTogether(async function* (length) {
      for (let i = 0; i < length; i++) yield i;
    }),
  asyncGeneratorThatAwaitsGivesEachOnce: () =>
    drainTogether(async function* (length) {
      for (let i = 0; i < length; i++) (queueMicrotask(opaque), yield i & 1 ? i : await i);
    }),

  contextOfBodyStaysThere: () =>
    loopKeepsItsContext(async function* (enter) {
      await 0;
      enter();
      yield Promise.resolve().then();
    }),
  contextOfThenStaysThere: () =>
    loopKeepsItsContext(async function* (enter) {
      await 0;
      yield {
        get then() {
          enter();
        },
      };
    }),

  callThatOnlyCountsLetsGoOfList() {
    const count = hidden(function () {
      return arguments.length;
    });
    const ignore = hidden(() => 100);
    const call = list => count(...list) + ignore.apply(null, list);
    forEachOfMany(
      () => range(100),
      (list, ...counts) => check(`${counts}` === "200,200,100" && list.reverse()[0] === 0, counts),
      call,
      call,
      list => list.reverse().length,
    );
  },

  searchAmongConstantWordsLetsGoOfList() {
    const [indexOf, includes] = hidden([[].indexOf, [].includes]);
    const make = () => ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r"];
    const search = list => [indexOf.call(list, "b"), indexOf.call(list, "q"), includes.call(list, "z")].join();
    forEachOfMany(
      make,
      (list, ...found) => check(found.every(each => each === "1,16,false") && list.push("t") === 20, found),
      search,
      list => [search(list), list.push("s")][0],
    );
  },

  truthOfElementsIsAskedWhileListIsConverted() {
    const box = { list: [1] };
    const convert = () => {
      const list = (box.list = range(200).fill(1));
      list[0] = 1.5;
      list[1] = "text";
    };
    const ask = () => {
      const kept = box.list.filter(Boolean);
      check(kept.length === 1 || (kept.length === 200 && kept.slice(2).every(value => value === 1)), kept);
      check(box.list.every(Boolean) && !box.list.map(Boolean).includes(false), "an element is false");
    };
    race(convert, ask, ask);
  },

  entriesThatAreTakenApartComeOnce() {
    const drain = hidden(entries => {
      let sum = 0;
      for (const [key, value] of entries) sum += key === value ? key + 1 : NaN;
      return sum;
    });
    inRounds(
      () => new Map(range(500).entries()).entries(),
      (_, sums) => check(sums[0] + sums[1] === 250 * 501, sums),
      drain,
      drain,
    );
  },

  tableOfNumbersGrowsWhileItIsWalked() {
    const fill = first => map => range(20).forEach(i => map.set(first + i, first + i));
    forEachOfMany(
      () => new Map(),
      map => check(map.size === 40 && range(20).every(i => map.get(i) === i && map.has(i + 0.5)), map.size),
      fill(0),
      fill(0.5),
      map => map.forEach((value, key) => check(value === key, key)),
    );
  },

  storeThroughProxyWithoutTrapIsNotLost() {
    "use strict";
    const handler = {};
    inRounds(
      round => (round & 1 ? { storedThroughProxy: 0 } : JSON.parse('{"storedThroughProxy":0}')),
      (object, [last, frozen]) => check(last === frozen && object.storedThroughProxy === last, [last, frozen]),
      object => {
        const proxy = opaque(new Proxy(object, handler));
        let last = 0;
        attempt(() => {
          for (; last < 1000; last++) proxy.storedThroughProxy = last + 1;
        });
        return last;
      },
      object => Object.freeze(object).storedThroughProxy,
    );
  },

  otherThreadSettlesWhatConsumerAwaits() {
    const box = { resolve: undefined };
    const pending = round => {
      const { promise, resolve } = Promise.withResolvers();
      box.resolve = () => resolve(round);
      for (let i = round % 61; i--;) opaque(i);
      return promise;
    };
    async function* awaits(round) {
      await 0;
      yield await pending(round);
    }
    function* yields(round) {
      yield pending(round);
    }
    return besideThread(
      () => box.resolve && Atomics.exchange(box, "resolve", undefined)(),
      async round => {
        await 0;
        for await (const item of round & 1 ? awaits(round) : yields(round)) check(item === round, item);
      },
    );
  },

  // On ARM64 the calls of these two cases have frames and exits of their own, for load fences. They cannot show that a fence is missing.
  builtinsAreTailCalledByValue() {
    const item = hidden({ x: 1 });
    const isItem = value => check(value === item, value);
    const list = length => opaque(Array.from({ length }, () => item));
    const call0 = hidden((object, key) => object[key]());
    const call1 = hidden((object, key, a) => object[key](a));
    const call2 = hidden((object, key, a, b) => object[key](a, b));
    const call3 = hidden((object, key, a, b, c) => object[key](a, b, c));
    const forward = hidden((method, object, a) => method.call(object, a));
    const spread = hidden((callee, values) => callee(...values));
    const map = hidden(new Map([[1, item]]));
    const heir = hidden(Object.create(item));
    // The long one is over maxListLengthCopiedTwice.
    const [few, long] = [list(3), list(5000)];
    function callAll() {
      // Long enough for the thread to own the lists.
      for (let i = 0, stack = list(3); i < 2000; i++) {
        stack.push(item);
        isItem(call0(stack, "pop"));
      }
      for (let i = 0; i < 2000; i++) {
        isItem(call1(map, "get", 1));
        isItem(forward(map.get, map, 1));
        isItem(forward(Object.getPrototypeOf, undefined, heir));
        isItem(call0(few, "slice")[2]);
        isItem(call1(few, "slice", 1)[1]);
        isItem(call2(few, "slice", 1, 2)[0]);
        isItem(call1(few, "concat", few)[5]);
        isItem(call0(few, "pop"));
        isItem(call0(few, "shift"));
        isItem(call2(few, "splice", 0, 1)[0]);
        check(few.push(item, item, item) === 3, few.length);
      }
      // The stubs leave these to the runtime.
      isItem(call0(list(3), "pop"));
      isItem(call0(list(300), "shift"));
      isItem(call1(few, "concat", item)[3]);
      isItem(call2(list(3), "splice", 0, 2)[1]);
      isItem(call3(few, "splice", 0, 1, item)[0]);
      isItem(spread(Array.of, long)[4999]);
      isItem(opaque(Array.of)(...long)[4999]);
    }
    new Thread(callAll).join();
    callAll();

    const even = hidden((pair, n) => (n ? pair[opaque("odd")](pair, n - 1) : item));
    const odd = hidden((pair, n) => pair.even.call(pair, pair, n - 1));
    isItem(even({ even, odd }, 1e6));
  },

  stubsCallCodeWithSharedValues() {
    const item = hidden({ x: 1 });
    const isItem = value => check(value === item, value);
    let stores = 0;
    const store = value => (isItem(value), ++stores);
    const object = hidden(Object.defineProperty(JSON.parse("{}"), "a", { get: () => item, set: store }));
    const handler = hidden({ get: () => item, set: (target, key, value) => store(value), has: () => true });
    const proxy = hidden(new Proxy({}, handler));
    const tester = hidden(Object.defineProperty(function () {}, Symbol.hasInstance, { value: () => true }));
    const last = hidden(function (...values) {
      return values[values.length - 1];
    });
    const lists = [1, 4, 5, 6, 7, 8, 20].map(length => hidden([...range(length - 1), item]));
    const map = hidden(new Map());
    const getInTailPosition = hidden(table => table.get(1));
    function callAll() {
      for (let i = 0; i < 200; i++) {
        isItem(object[opaque("a")]);
        object[opaque("a")] = item;
        isItem(proxy.a);
        proxy.a = item;
        check("a" in proxy, "in");
        check(item instanceof tester, "instanceof");
        for (const list of lists) {
          isItem(last(...list));
          isItem(last(0, ...list));
          isItem(new last(...list));
        }
        isItem(last.apply(null, opaque({ length: 1, 0: item })));
        map.set(1, item);
        isItem(getInTailPosition(map));
      }
    }
    new Thread(callAll).join();
    callAll();
    check(stores === 800, stores);
  },
};

Promise.resolve(cases[process.argv[2]]()).then(() => console.log(process.argv[2]));
