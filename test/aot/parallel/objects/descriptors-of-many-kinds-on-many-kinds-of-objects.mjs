// Object.getOwnPropertyDescriptors() and Object.defineProperties(), together and apart, over sources and targets of many kinds.
const symbol = Symbol("symbol"),
  hidden = Symbol("hidden");
const shown = value =>
  typeof value === "function"
    ? "function"
    : typeof value === "symbol"
      ? String(value)
      : typeof value === "object" && value
        ? "object"
        : typeof value + ":" + String(value);
// A minified program has other names for its classes.
const told = object =>
  Reflect.ownKeys(object)
    .filter(key => key !== "name")
    .map(key => {
      const own = Object.getOwnPropertyDescriptor(object, key);
      return (
        String(key) +
        "=" +
        Object.keys(own)
          .map(name => name[0] + name[1] + ":" + shown(own[name]))
          .join(",")
      );
    })
    .join(" | ");
class Point {
  #secret = 7;
  x = 1;
  y = 2.5;
  get size() {
    return this.#secret;
  }
  method() {}
  static made = 1;
  static get made2() {
    return 2;
  }
}
class Heir extends Point {
  z = "z";
  [symbol] = 3;
}
const many = count => {
  const made = {};
  for (let i = 0; i < count; i++) made["name" + i] = i;
  return made;
};
const sources = {
  empty: () => ({}),
  literal: () => ({ a: 1, b: "two", c: null, d: undefined, e: [1], f: () => 6, g: 1.5, h: true }),
  accessors: () => ({
    a: 1,
    get b() {
      return 2;
    },
    set c(value) {},
    get d() {
      return 1;
    },
    set d(value) {},
  }),
  symbols: () => ({ [symbol]: 1, a: 2, [hidden]: 3, b: 4 }),
  numbers: () => ({ 10: "ten", a: 1, 2: "two", "-1": 3 }),
  frozen: () =>
    Object.freeze({
      a: 1,
      get b() {
        return 2;
      },
    }),
  sealed: () => Object.seal({ a: 1, b: 2 }),
  odd: () =>
    Object.defineProperties(
      { z: 1 },
      { hidden: { value: 2 }, fixed: { value: 3, enumerable: true }, kept: { get: () => 4, configurable: true } },
    ),
  odder: () => {
    const made = { a: 1, b: 2, c: 3 };
    delete made.b;
    made.d = 4;
    made.b = 5;
    return made;
  },
  instance: () => new Point(),
  heir: () => new Heir(),
  prototype: () => Point.prototype,
  classItself: () => Point,
  arrow: () => {
    const made = () => 1;
    made.extra = 1;
    return made;
  },
  list: () => Object.assign([1, , 3], { more: 1 }),
  nothingAbove: () => Object.assign(Object.create(null), { a: 1, __proto__: 2 }),
  below: () => Object.create({ above: 1 }, { own: { value: 1, enumerable: true } }),
  proto: () => JSON.parse('{"__proto__":1,"a":2,"constructor":3}'),
  parsed: () => JSON.parse('{"a":{"b":1},"c":[2],"d":"text"}'),
  many: () => many(100),
  moreThanMany: () => many(140),
  accessorsOverMany: () =>
    Object.defineProperties(many(140), {
      late: {
        get() {
          return 1;
        },
        enumerable: true,
        configurable: true,
      },
    }),
  view: () => new Uint8Array(2),
  text: () => "ab",
  proxy: () =>
    new Proxy(
      {
        a: 1,
        get b() {
          return 2;
        },
      },
      {},
    ),
};
const targets = {
  literal: () => ({}),
  nothingAbove: () => Object.create(null),
  below: () =>
    Object.create({
      set a(value) {
        console.log("a setter ran");
      },
      get b() {
        return "above";
      },
    }),
  holder: () => ({ a: "was", z: "was" }),
  accessor: () => ({
    get a() {
      return "was";
    },
    set b(value) {
      console.log("a setter ran");
    },
  }),
  fixed: () => Object.defineProperty({}, "a", { value: 1 }),
  closed: () => Object.preventExtensions({}),
  frozen: () => Object.freeze({ a: 1 }),
  arrow: () => () => 1,
  classItself: () => class {},
  list: () => [],
  instance: () => new Point(),
};
const attempt = (label, run) => {
  let line;
  try {
    line = run();
  } catch (error) {
    line = error.name + ": " + error.message;
  }
  console.log(label, line.length > 500 ? line.length + " " + line.slice(0, 120) + " .. " + line.slice(-120) : line);
};
for (const [name, source] of Object.entries(sources)) {
  attempt("described " + name, () => {
    const all = Object.getOwnPropertyDescriptors(source());
    return (
      Reflect.ownKeys(all).length +
      " " +
      Reflect.ownKeys(all)
        .filter(key => key !== "name")
        .map(key => String(key) + "{" + told(all[key]) + "}")
        .join(" ") +
      " " +
      (Object.getPrototypeOf(all) === Object.prototype)
    );
  });
  for (const [kind, target] of Object.entries(targets)) {
    attempt(name + " on " + kind, () => {
      const made = target();
      const before = made;
      const after = Object.defineProperties(made, Object.getOwnPropertyDescriptors(source()));
      return (before === after) + " " + told(after);
    });
    attempt(name + " on " + kind + " in two steps", () => {
      const made = target();
      const all = Object.getOwnPropertyDescriptors(source());
      try {
        Object.defineProperties(made, all);
      } catch (error) {
        return error.message + " " + told(made);
      }
      return told(made) + " " + JSON.stringify(made);
    });
  }
}
const maps = {
  halves: () => ({
    a: {},
    b: { value: 1 },
    c: { get: undefined },
    d: { set(value) {} },
    e: { writable: true },
    f: { enumerable: 1, configurable: "yes", value: 2 },
  }),
  hiddenEntries: () => Object.defineProperty({ a: { value: 1 } }, "b", { value: { value: 2 } }),
  lazyEntries: () => ({
    a: { value: 1 },
    get b() {
      return { value: 2, enumerable: true };
    },
  }),
  lazyMembers: () => ({
    a: { value: 1 },
    b: {
      get value() {
        return 2;
      },
      get enumerable() {
        console.log("asked");
        return true;
      },
    },
  }),
  heirs: () => ({ a: Object.create({ value: 1, enumerable: true }) }),
  wrong: () => ({ a: { value: 1, enumerable: true }, b: 1 }),
  wrongGetter: () => ({ a: { value: 1, enumerable: true }, b: { get: 1 } }),
  mixed: () => ({ a: { value: 1, get() {} } }),
  symbols: () => ({ [symbol]: { value: 1, enumerable: true }, a: { value: 2, enumerable: true } }),
  indices: () => ({ 3: { value: 1, enumerable: true }, 1: { value: 2 }, a: { value: 3 } }),
  shared: () => {
    const one = { value: 1, writable: true, enumerable: true, configurable: true };
    return { a: one, b: one };
  },
};
for (const [name, map] of Object.entries(maps)) {
  for (const [kind, target] of Object.entries(targets))
    attempt("map " + name + " on " + kind, () => {
      const made = target();
      try {
        Object.defineProperties(made, map());
      } catch (error) {
        return error.message + " " + told(made);
      }
      return told(made);
    });
  attempt("map " + name + " by create", () => told(Object.create({ above: 1 }, map())));
}
const self = { a: { value: 1 } };
attempt("on itself", () => told(Object.defineProperties(self, self)));
const copy = Object.defineProperties(
  {},
  Object.getOwnPropertyDescriptors({
    a: 1,
    get b() {
      return this.a;
    },
  }),
);
copy.a = 5;
attempt("a copy lives", () => copy.b + " " + delete copy.a + " " + copy.b + " " + Object.keys(copy));
const above = Object.defineProperties(
  {},
  Object.getOwnPropertyDescriptors({
    get late() {
      return this.held;
    },
  }),
);
const beneath = Object.create(above, Object.getOwnPropertyDescriptors({ held: 9 }));
attempt(
  "a prototype",
  () => beneath.late + " " + (Object.defineProperties(above, { more: { value: 1 } }), beneath.more),
);
