// The profile only sees the objects being made and used. With an argument, all else is done to them.
import { inspect, isDeepStrictEqual } from "node:util";

const text = n => "text " + n;
const any = x => (globalThis.kept = x);
const literal = (count, name, isOn, part) => any({ count, name, isOn, part, next: null });
function Plain(count, name, isOn, part) {
  ((this.count = count), (this.name = name), (this.isOn = isOn), (this.part = part), (this.next = null));
}
Plain.prototype.twice = function () {
  return 2 * this.count;
};
class WithFields {
  next = null;
  count;
  constructor(count, name, isOn, part) {
    ((this.count = count), (this.name = name), (this.isOn = isOn), (this.part = part));
  }
}
const makers = [literal, (...a) => any(new Plain(...a)), (a, b, c, d) => any(new WithFields(a, b, c, d))];
const read = o => [o.count, o.name, o.isOn, o.part, o.next];
const writers = [(o, v) => (o.count = v), (o, v) => (o.name = v), (o, v) => (o.isOn = v), (o, v) => (o.next = v)];
const around = (o, f) => [o.name, (o.count = 1), void f(o), o.name, o.count, (o.name = "later"), o.name];

// The solver knows the slots of these.
const known = [];
function proven(value) {
  const o = { first: 1, second: text(known.length), third: true };
  known.push(o);
  known[known.length >> 1].second = value;
  return [known[known.length >> 1].second, known[0].first, Object.keys(o)];
}

// Each of these lets other code have the instance.
let seen;
const leaky = [
  function Passes() {
    ((this.a = this.b = 1), (seen = this));
  },
  function Captures() {
    ((this.a = 1), (this.b = () => void (this.a = 2)));
  },
  function Returns(other) {
    this.a = this.b = 1;
    if (other) return (seen = other);
  },
  class HasSetter {
    constructor() {
      this.a = this.b = this.c = 1;
    }
    set c(_) {
      seen = this;
    }
  },
  function GetsSetter() {
    this.a = this.b = 1;
  },
  class InField {
    a = 1;
    b = !(seen = this);
  },
];
const builders = [(F, x) => new F(x), (F, x) => new F(x), (F, x) => new F(x), F => new F(), F => new F(), F => new F()];

// It begins like one that is packed, and the other is smaller than a Body.
const longer = o => any({ count: 1, name: "", isOn: true, part: 0.5, next: null, ...o });
const tiny = only => any({ only });

const all = [];
for (let n = 0; n < 3000; n++) {
  for (const make of makers) {
    const o = make(n, text(n), n > 5, n / 3);
    [n, text(n), false, all[0]].forEach((value, at) => writers[at](o, value));
    all.push(o, read(o).length);
  }
  around(literal(n, "", true, 0.5), n & 1 ? any : read);
  proven(text(n));
  all.push(longer(null), tiny(text(n)));
  leaky.forEach((F, at) => all.push(builders[at](F)));
}
Bun.gc(true);

class Stamp extends class {
  constructor(o) {
    return o;
  }
} {
  #mark = text(1);
  static of = o => o.#mark;
}
const odd = [
  0,
  -0,
  1.5,
  NaN,
  2 ** 31,
  -(2 ** 31),
  2 ** 32,
  5e-324,
  2 ** 63,
  "1",
  1n,
  Symbol.iterator,
  null,
  undefined,
  true,
  [1],
];
const deeds = [
  ...odd.flatMap(value => writers.map(write => o => write(o, value))),
  ...odd.map(value => o => Object.keys(o).map(key => (o[key] = value))),
  o => (o.more = 1),
  o => (o[0] = o[Symbol.for("s")] = 1),
  o => delete o.name,
  o => delete o[Object.keys(o).at(-1)],
  o => delete o.missing,
  Object.freeze,
  Object.seal,
  Object.preventExtensions,
  o => [Object.isFrozen(Object.seal(o)), Object.isSealed(o), (o.name = 1), Reflect.deleteProperty(o, "count")],
  o => Object.defineProperty(o, "name", { value: "same" }),
  o => Object.defineProperty(o, "name", { enumerable: false }),
  o => Object.defineProperty(o, "count", { writable: false }),
  o => Object.defineProperty(o, "name", { get: () => "got", set() {} }),
  o => [Object.defineProperty(o, "more", { value: 1 }).more, (o.name = 1)],
  o => [
    Object.defineProperties({}, { a: Object.assign(o, { value: 1 }) }).a,
    Error.captureStackTrace(o),
    delete o.stack && delete o.originalLine && delete o.originalColumn,
  ],
  o =>
    [Map, Error, Promise].map(C =>
      read(
        Reflect.construct(
          C,
          C === Promise ? [any] : [],
          Object.assign(function () {}, { prototype: o }),
        ),
      ),
    ),
  o => [Array.prototype.push.call(o, 1), Array.from(o), Object.fromEntries([o])],
  o => Object.setPrototypeOf(o, null),
  o => [Object.setPrototypeOf(o, literal(1, "above", true, 0)), delete o.name],
  o => {
    const child = Object.create(o);
    return [read(child), child.missing, (child.isOn = 1), (o.name = 1), read(child), (o.missing = 1), child.missing];
  },
  o => read(Object.setPrototypeOf([], o)),
  o =>
    read(
      Reflect.construct(
        Plain,
        [1],
        Object.assign(function () {}, { prototype: o }),
      ),
    ),
  o => [Object.setPrototypeOf(o, Object.getPrototypeOf(o)) instanceof Object, o instanceof Plain, `${o}`, o[1]],
  o => [Stamp.of(new Stamp(o)), (o.name = 2), Stamp.of(o)],
  o => [new WeakMap([[o, 1]]).get(o), new Set([o]).has(o), new WeakRef(o).deref() === o],
  o => [{ ...o }, { a: 1, ...o, b: 2 }, Object.assign({}, o), Object.entries(o), structuredClone(o)],
  ({ name, ...others }) => others,
  o => Object.assign(o, { name: 1, more: 2 }, literal(1, "", true, 1)),
  o =>
    Object.assign(
      {
        set count(_) {
          ((o.name = 1), delete o.part);
        },
      },
      o,
    ).name,
  o => ((o.name = { toJSON: () => ((o.isOn = 1), delete o.part) }), JSON.stringify(o)),
  o => JSON.stringify(o, (key, value) => ((o.isOn = key), value)),
  o => {
    const out = [];
    for (const key in o) (out.push(key, typeof o[key]), (o.isOn = 1), delete o.part);
    return out;
  },
  o => [Reflect.get(o, "name", {}), Reflect.set({}, "name", 1, o), Reflect.set(o, "count", "", {}), "name" in o],
  o => [o.__lookupGetter__("name"), Object.hasOwn(o, "name"), o.propertyIsEnumerable("name"), o.twice?.()],
  o => [read(new Proxy(o, {})), (new Proxy(o, {}).name = 1), isDeepStrictEqual(o, { ...o }), Bun.inspect(o)],
  o => (
    (o.name = function () {
      return this.count;
    }),
    o.name()
  ),
  o => Plain.call(o, "a", 1, 2, 3),
  o => new Function("o", "return [o.name, o.name = 1, o.count++, Object.keys(o)]")(o),
];
const show = f => {
  try {
    return inspect(f(), { breakLength: Infinity, compact: true });
  } catch (error) {
    return error.name;
  }
};
if (process.argv[2]) {
  for (const make of makers) {
    for (const value of odd)
      for (let at = 0; at < 4; at++) console.log(show(() => read(make(...[1, "", true, 1].with(at, value)))));
    for (const [id, deed] of deeds.entries()) {
      // The second one meets what the caches have learned from the first.
      const objects = [0, 1, 2].map(n => make(n, text(n), true, 0.5));
      Bun.gc(false);
      const results = objects.map((o, n) => show(() => (n < 2 ? deed(o) : around(o, deed))));
      (Bun.gc(false), any(Array.from({ length: 200 }, (_, n) => text(n))));
      console.log(id, ...results, ...objects.map(o => show(() => [read(o), Object.getOwnPropertyDescriptors(o)])));
    }
  }
  console.log(show(() => odd.map(proven)));

  console.log(
    show(() => [
      longer({ name: 1, more: 2 }),
      longer({}),
      odd.map(() => tiny("")).filter((o, n) => n & 1 || (o.only = 1)),
    ]),
  );

  const { prototype } = leaky[4];
  function set(value) {
    (delete prototype.b, ((seen = this).b = value));
  }
  Object.defineProperty(prototype, "b", { set, configurable: true });
  leaky.forEach((F, at) => {
    const o = builders[at](F, Reflect.construct(leaky[2], []));
    console.log(F.name, o === seen, typeof o.b === "function" && o.b(), o.a);
  });
  console.log(builders[4](leaky[0]) === seen, builders[4](Array), builders[4](Plain.bind()).next);
}
console.log(all.length, read(all[0])[1]);
