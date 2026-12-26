// Each loop runs until its caches are full. Then what they rely on is changed, between two rounds and in the middle of one.
const unseen = value => Reflect[JSON.parse('"get"')]([value], 0);
let pending;
const interrupt = () => void pending?.();
function trial(name, round, ...changes) {
  console.log(name);
  for (const change of [() => {}, ...changes]) {
    const results = new Set();
    for (let n = 0; n < 400; n++) {
      pending = n === 200 ? () => ((pending = undefined), unseen(change)()) : undefined;
      try {
        results.add(JSON.stringify(round()));
      } catch (e) {
        results.add(e.name);
      }
      interrupt();
    }
    console.log(" ", ...results);
  }
}
const assign = unseen((o, key, value) => void (o[key] = value));
const define = unseen(Object.defineProperty);
const inherit = unseen(Object.setPrototypeOf);
const remove = unseen(Reflect.deleteProperty);
const answer = value => unseen(() => value);

function Base() {}
Base.prototype.name = function () {
  return "base";
};
function Left() {
  this.a = 1;
}
Left.prototype = Object.create(Base.prototype);
Left.prototype.size = function () {
  return this.a;
};
function Right() {
  this.b = 2;
}
Right.prototype = new Base();
Right.prototype.size = function () {
  return this.b;
};
class Middle {
  size() {
    return 3;
  }
}
class List extends Array {
  size() {
    return this.length;
  }
}
const [left, right] = [new Left(), new Right()];
const things = [left, right, new Middle(), new List(4)];
function setSize(o, f) {
  for (let n = 0; n < 100; n++) o.size = f;
}
trial(
  "methods",
  () => {
    const found = [];
    for (const thing of things)
      found.push(thing.size(), left.size(), left.name(), interrupt(), thing.size(), left.size(), left.name());
    return found;
  },
  () => setSize(unseen(Left.prototype), answer(5)),
  () => setSize(unseen(Left.prototype), answer(6)),
  () => setSize(unseen(Right.prototype), answer(7)),
  () => setSize(unseen(Right.prototype), answer(8)),
  () => setSize(unseen(Middle.prototype), answer(9)),
  () => setSize(unseen(List.prototype), answer(10)),
  () => unseen(Object.assign)(Left.prototype, { size: answer(11) }),
  () => unseen(Reflect.set)(Base.prototype, "name", answer(12)),
  () => assign(Left.prototype, "name", answer(13)),
  () => remove(Left.prototype, "name"),
  () => assign(Base.prototype, "name", 14),
  () => define(Base.prototype, "name", { value: answer(15) }),
  () => define(Base.prototype, "name", { get: () => answer(16) }),
  () => inherit(Left.prototype, { name: answer(17) }),
  () => inherit(Left.prototype, new Proxy({}, { get: () => answer(18) })),
  () => inherit(right, Middle.prototype),
  () => assign(things[2], "size", answer(19)),
  () => assign(things, 1, "text"),
  () => assign(String.prototype, "size", answer(20)),
  () => assign(things, 1, null),
);

function Runner(run) {
  this.hits = 0;
  this.run = run;
}
function Heir() {
  this.k = 1;
}
Heir.prototype = new Runner(function () {
  return 1;
});
function touch(runner, run) {
  for (let n = 0; n < 500; n++) {
    runner.hits++;
    if (run) runner.run = run;
  }
}
const runners = [
  new Heir(),
  new (class {
    run() {
      return 2;
    }
  })(),
  new (class {
    run() {
      return 3;
    }
  })(),
];
trial(
  "a prototype that is an instance",
  () => {
    let sum = 0;
    for (const runner of runners) sum += runner.run();
    return sum;
  },
  () => touch(Heir.prototype, null),
  () => touch(Heir.prototype, answer(10)),
);

function Old(x) {
  this.x = x;
}
function Other() {}
class Parent {}
class Child extends Parent {}
const values = [new Old(1), new Child(), [], {}, Object.create(null), Old, "a", 1, 1n, null, Symbol(), new Map()];
const constructors = [Old, Parent, Object, Array, Function, Map, Old.bind()];
function setPrototype(f, prototype) {
  for (let n = 0; n < 100; n++) f.prototype = prototype;
}
trial(
  "instanceof and new",
  () => {
    let found = "";
    for (const value of values) {
      for (const f of constructors) found += +(value instanceof f);
      found += [
        value instanceof Old,
        new Old(2).tag,
        interrupt(),
        value instanceof Old,
        new Old(2).tag,
        new Old(3) instanceof Old,
      ];
    }
    return Bun.hash.crc32(found);
  },
  () => setPrototype(unseen(Old), { tag: 1 }),
  () => setPrototype(unseen(Old), { tag: 2 }),
  () => (setPrototype(unseen(Other), {}), setPrototype(unseen(Old), Parent.prototype)),
  () => assign(Old, "prototype", 3),
  () => define(Old, "prototype", { value: { tag: 4 } }),
  () => unseen(Object.assign)(Old, { prototype: { tag: 5 } }),
  () => unseen(Reflect.set)(Old, "prototype", { tag: 6 }),
  () => {
    for (let n = 0; n < 300; n++) assign(Old, "k" + n, n);
  },
  () => (remove(Old, "name"), remove(Old, "k1")),
  () => setPrototype(unseen(Old), { tag: 7 }),
  () => Bun.gc(true),
  () => inherit(Child.prototype, Old.prototype),
  () => inherit(Old.prototype, Map.prototype),
  () => inherit(values[2], Parent.prototype),
  () => inherit(values[3], new Proxy({}, { getPrototypeOf: () => Parent.prototype })),
  () => define(Parent, Symbol.hasInstance, { value: v => !v, configurable: true }),
  () => define(Parent, Symbol.hasInstance, { value: Function[Symbol.hasInstance], writable: true }),
  () => assign(Parent, Symbol.hasInstance, () => true),
  () => remove(Parent, Symbol.hasInstance),
  () => inherit(Old, { [Symbol.hasInstance]: () => true }),
  () => assign(constructors, 0, 1),
  () => assign(constructors, 0, undefined),
  () => assign(constructors, 0, () => {}),
);

const arrow = Object.assign(() => {}, { prototype: Parent.prototype });
trial(
  "instanceof of a function whose prototype has no attributes",
  () => values.map(value => +(value instanceof arrow)).join(""),
  () => assign(arrow, "prototype", Array.prototype),
  () => unseen(Object.assign)(arrow, { prototype: Map.prototype }),
  () => unseen(Reflect.set)(arrow, "prototype", Parent.prototype),
);

function Returning(value) {
  this.count = arguments.length;
  this.isNew = new.target === Returning;
  return value;
}
class Fields {
  a;
  b = 1;
  c;
  #d;
  constructor(a, b, c) {
    this.b = a;
    this.b = b;
    this.#d = a;
    this.a = c(this);
    this.c = this.#d;
  }
}
class Derived extends Fields {
  c = "own";
  constructor(a) {
    super(a, a, JSON.stringify);
    this.a += new.target.name;
  }
}
const steps = [JSON.stringify];
trial(
  "constructors",
  () => {
    const found = [];
    for (const value of [1, null, "a", { other: 1 }, [2]])
      found.push(
        new Returning(value),
        new Returning(),
        new Returning(1, 2, 3, 4, 5),
        Returning.call({}, value),
        new Fields(value, 2, steps[0]),
        new Derived(value),
      );
    return found;
  },
  () => assign(steps, 0, Object.freeze),
);

class Cursor {
  constructor(options) {
    Object.assign(this, options);
    this.at = 0;
    this.step = 2;
  }
}
const cursors = [new Cursor(JSON.parse('{ "a": 1 }'))];
function advance(cursor) {
  cursor.at = 1;
  const before = cursor.step;
  interrupt();
  cursor.at += cursor.step;
  return [before, cursor];
}
function teach(options) {
  const other = new Cursor(unseen(options));
  for (let n = 0; n < 5000; n++) (advance(other), advance(new Cursor(unseen({ ...options, z: 1 }))));
}
trial(
  "learned slots",
  () => cursors.map(advance),
  () => teach({ step: 1, b: 1, at: 1 }),
  () => teach({}),
  () => cursors.push(new Cursor(unseen({ b: 1, c: 2, d: 3 }))),
  () => assign(cursors[0], "step", "text".repeat(unseen(9))),
  () => remove(cursors[0], "a"),
  () => define(cursors[0], "step", { get: answer(5) }),
  () => define(cursors[1], "at", { writable: false }),
  () => assign(cursors, 1, undefined),
);

class Tally {
  constructor(options) {
    Object.assign(this, options);
    this.total = 0;
  }
}
const tallies = [new Tally(unseen({}))];
const count = tally => ((tally.total = 5), tally);
trial(
  "the first slot",
  () => tallies.map(count),
  () => {
    for (let n = 0; n < 500; n++) count(new Tally(unseen(n & 1 ? { a: 1 } : { b: 1 })));
    assign(tallies[0], "total", 1);
  },
);

function borrowed(a) {
  return [this?.x, a];
}
const lenders = [borrowed];
trial(
  "call",
  () => {
    const found = [];
    for (const f of lenders) found.push(f.call(), f.call({ x: 1 }, interrupt()), f.call(null, 1, 2, 3, 4, 5));
    return found;
  },
  () => assign(lenders, 1, borrowed.bind({ x: 2 })),
  () => assign(lenders, 1, { call: answer(3) }),
  () => assign(lenders, 1, Parent),
  () => assign(lenders, 1, Object.create(Function.prototype)),
  () => assign(lenders, 1, new Proxy(borrowed, {})),
  () => assign(borrowed, "call", answer(4)),
);

const compared = [{}, {}, null];
trial(
  "comparisons",
  () => {
    let found = "";
    for (const a of compared) {
      for (const b of compared) found += +(a == b) + 2 * (typeof a !== typeof b) + 4 * (typeof a === b);
      switch (typeof a) {
        case "object":
          found += "o";
        case "function":
          found += "f";
          break;
        default:
          found += "d";
        case "number":
          found += "n";
      }
    }
    return found;
  },
  ...[undefined, 1, "1", "num" + unseen("ber"), true, 1n, [1], { valueOf: () => 1 }, Old, Symbol()].map(
    v => () => unseen(compared).push(v),
  ),
);

const depth = 5000;
const swap = (n, a, b, c) => (n ? swap(n - 1, b, a) : [a, b, c]);
const collect = (n, all, first = n) => (n ? collect(n - 1, [...all, () => n + first]) : all.map(f => f()));
const walker = step =>
  function walk(n, sum, other) {
    return n ? other(n - 1, sum * 2 + step, walk) : sum;
  };
function lastTwo(n, a, b) {
  return n ? lastTwo(n - 1, () => n, a) : a() + ":" + b();
}
class Link {
  constructor(next) {
    this.next = next;
  }
  count(n) {
    return this.next ? this.next.count(n + 1) : n;
  }
}
let chain = null;
for (let n = 0; n < depth; n++) chain = new Link(chain);
trial(
  "tail calls",
  () => [
    swap(depth + 1, {}, "b", 3),
    collect(3, [], 7),
    walker(1)(9, 0, walker(2)),
    chain.count(0),
    lastTwo(
      4,
      () => 8,
      () => 9,
    ),
  ],
  () => assign(chain.next.next, "count", answer(1)),
  () => assign(chain.next, "next", 1),
);

function countInstances(value, f) {
  let count = 0;
  for (let n = 0; n < 500; n++) count += value instanceof f;
  return count;
}
const classes = Array.from({ length: 50 }, (_, n) => {
  class Passing {
    static n = n;
  }
  return (countInstances(new Child(), Passing), countInstances({}, Passing), new WeakRef(Passing));
});
await Bun.sleep(1);
Bun.gc(true);
console.log("instanceof keeps no class alive", classes.filter(ref => ref.deref()).length < 10);
