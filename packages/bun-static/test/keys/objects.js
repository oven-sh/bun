// Every kind of access, with every kind of key, to every kind of object.

import { pick, random, repeat, report, respell, step } from "./random.js";

const STEMS = ["k", "k", "é", "鍵", "-", "7", "more/than/sixteen/", "more/than/thirty/two/characters/", "y".repeat(93)];
const MENTIONED = ["id", "other", "$", "", "length", "name", "stack", "lastIndex", "valueOf", "12", "-3", "-0"];
const NUMBERS = [0, -0, 1, 2, 15, 16, 40, -1, -2, 1.5, 2 ** 30 - 1, 2 ** 30, -(2 ** 30), -(2 ** 30) - 1, 2 ** 32, NaN];
function declared() {}
declared.toString = () => "id";
const CONVERTED = [1n, 40n, 2n ** 70n, declared, [2], { toString: () => "other" }, Math, null, undefined, true];
const SYMBOLS = [Symbol("first"), Symbol.for("second")];

const isFiller = key => typeof key === "string" && key.startsWith("filler");
const text = value => (typeof value === "function" ? "function" : Object(value) === value ? "object" : String(value));
const show = o => Object.entries(o).flatMap(([key, value]) => (isFiller(key) ? [] : [key, text(value)]));

for (let round = 0; round < 30; round++) {
  const stem = pick(STEMS);
  const made = [0, 1, 2, 3].map(n => `${stem}${round}_${n}`);
  const keys = [...made, ...made, pick(MENTIONED), pick(MENTIONED), pick(NUMBERS), pick(NUMBERS), pick(SYMBOLS)];
  keys.push(String(keys.at(-2)), pick(CONVERTED));
  const anyKey = () => respell(pick(keys));

  class Thing {
    #secret = 1;
    constructor() {
      this.id = 1;
    }
    static is = o => #secret in o;
  }
  function filled(o) {
    for (let left = pick([1, 7, 20, 200]); left--;) o[`filler${left}.${round}`] = left;
    return o;
  }
  const top = {};
  const middle = Object.create(top);
  const large = filled({});
  const makers = [
    () => ({}),
    () => ({ id: 1, other: 2 }),
    () => new Thing(),
    () => Object.create(middle),
    () => Object.create(large),
    () => Object.create(null),
    () => Object.create([5, 6]),
    () => Object.create(new Proxy(top, {})),
    () => [1, , 3],
    () => Object.setPrototypeOf([1, , 3], middle),
    () => () => {},
  ];
  const pool = [top, middle, large, Thing.prototype, filled(new Thing()), filled(Object.create(middle))];
  pool.push(...makers.map(make => make()));
  const add = o => show((pool[6 + random(makers.length)] = o));
  const record = () => pick(pool.filter(o => typeof o === "object" && !Array.isArray(o)));

  const steps = {
    set: (o, key, value) => repeat(() => (o[key] = value)),
    get: (o, key) => text(repeat(() => o[key])),
    getAll: (_, key) => repeat(() => pool.map(o => o[key])).map(text),
    getNamed: o => repeat(() => [o.id, o.other, o.length, o.valueOf, Thing.is(o)]).map(text),
    setNamed: (o, _, value) => (repeat(() => (o.id = o.other = value)), show(o)),
    setLength: (o, _, value) => ((o.length = pick([0, 1, 2, 5, -1, 1.5, "1", value])), show(o)),
    ofText: (_, key) => ["", "abc", "雪と"].map(s => text(s[key])),
    has: (o, key) => repeat(() => [key in o, Object.hasOwn(o, key), {}.hasOwnProperty.call(o, key), "id" in o]),
    hasAll: (_, key) => repeat(() => pool.map(o => [key in o, Object.hasOwn(o, key), text(o[key])])),
    hasUnseen: (_, key) => [/a/, new Error()].map(o => repeat(() => [typeof o[key], key in o, Object.hasOwn(o, key)])),
    remove: (o, key) => delete o[key],
    build(_, key, value) {
      const [make, second] = [pick(makers), anyKey()];
      return add(
        repeat(() => {
          const o = make();
          o[key] = value;
          o.other = 2;
          o[second] = value + 1;
          return o;
        }),
      );
    },
    literal: (_, key, value) => add(repeat(() => ({ [key]: value, id: 3, [made[0]]: 4 }))),
    accessor: (o, key, value) =>
      Reflect.defineProperty(o, key, {
        get() {
          return value + pool.indexOf(this);
        },
        set: value % 3 ? next => (value = next + 1) : undefined,
        configurable: true,
        enumerable: !(value & 1),
      }),
    define: (o, key, value) =>
      Reflect.defineProperty(o, key, { value, writable: !(value & 2), configurable: true, enumerable: !!(value & 5) }),
    assign: o => show(Object.assign(o, record())),
    spread(_, key) {
      const [first, second] = [record(), record()];
      return add(repeat(() => ({ ...first, [key]: 5, ...second })));
    },
    copy: o => add(repeat(() => ({ ...o }))),
    rest(o, key) {
      const { [key]: value, id, ...others } = o;
      return [text(value), text(id), add(others)];
    },
    parse(_, key) {
      const json = `{"id":1,"${made[1]}":2,"${String(key)}":3,"${pick(made)}":4}`;
      return JSON.stringify(repeat(() => JSON.parse(json))) + add(JSON.parse(json));
    },
    stringify: () => JSON.stringify(record(), pick([null, made])),
    entries: (o, key) => add(Object.fromEntries([...Object.entries(o), [key, 7]])),
    loop(o) {
      const found = [];
      for (const key in o) if (!isFiller(key)) found.push(key, text(o[key]), Object.hasOwn(o, key), (key + "!").length);
      return found;
    },
    compare: (o, key) => [Object.keys(o).indexOf(key), new Set([...Object.keys(o), ...made]).size],
    clone: () => add(structuredClone({ ...record() })),
    relink: () => random(3) || Reflect.setPrototypeOf(pick([middle, Thing.prototype]), pick([top, large, null])),
    close: o => random(6) || !pick([Object.freeze, Object.seal, Object.preventExtensions])(o),
  };
  const names = [...Object.keys(steps), "set", "set", "getAll", "getAll", "build"];
  for (let n = 0; n < 200; n++) {
    const [name, at, key] = [n < 10 ? "set" : pick(names), random(pool.length), anyKey()];
    step(`${name} ${at} ${String(key)}`, () => steps[name](pool[at], key, random(1000)));
  }
  // What everything inherits from has a say too.
  if (round < 25) continue;
  for (const key of [made[0], -1, 40]) {
    const above = pick([Object.prototype, Array.prototype, String.prototype, Function.prototype]);
    const seen = new Set();
    Object.defineProperty(above, key, { get: () => "above", set: value => seen.add(value), configurable: true });
    let found = `${"abc"[key]}`;
    for (const o of [{}, filled({}), [], () => {}]) {
      o[key] = found.length;
      found += `${o[key]} ${key in o} ${Object.hasOwn(o, key)}`;
    }
    delete above[key];
    step("above", () => [found, ...seen]);
  }
}

// An object keeps a copy of a key that is cut from a large text, and a deleted key leaves its place in the index.
for (const padding of ["x", "雪"]) {
  const long = [30, 100, 250, 300].flatMap(length => [..."abcd"].map(last => last.padStart(length, "k")));
  const names = [...long, "7", "-1", "4294967294", "toString", "length", "lastIndex", "stack", "message"];
  const whole = names.join(",") + ",".padEnd(200_000, padding);
  const slices = names.map(name => whole.slice(whole.indexOf(name), whole.indexOf(name) + name.length));
  const parent = Object.fromEntries(slices.filter(() => random(2)).map(key => [key, "inherited"]));
  const others = [() => {}, new Uint8Array(8)].map(o => Object.assign(o, { [slices[0]]: 1, [slices[5]]: 2 }));
  const heirs = [null, parent, [1], new Proxy(parent, {}), ...others].map(proto => Object.create(proto));
  for (const o of [{}, /pattern/, new Error("text"), new Proxy({}, {}), ...heirs])
    for (let round = 0; round < 60; round++) {
      const key = pick(slices.slice(0, -3));
      if (random(2)) delete o[key];
      if (random(4)) Reflect.set(o, key, round);
      step("slices", () => slices.map(key => [key in o, Object.hasOwn(o, key), respell(key) in o, typeof o[key]]));
    }
}
report();
