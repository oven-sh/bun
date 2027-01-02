// Each operation is tried on a declared object and on its ordinary twin. It has to do the same to both, or be refused and do nothing.

import { inspect, isDeepStrictEqual, types } from "node:util";
import { runInNewContext } from "node:vm";

class Packed {
  count = 1;
  label;
  next = null;
  #secret = "s";
  constructor(label) {
    "use class Packed { #, count: int, label: string, next: Packed | null, #secret: string, flag: boolean, readonly ratio: number, rest }";
    this.label = label;
    this.flag = false;
    this.ratio = 0.5;
    this.rest = [label];
  }
  #tell() {
    return this.#secret;
  }
  get twice() {
    return 2 * this.count;
  }
  set twice(n) {
    this.count = n / 2;
  }
  show() {
    return this.#tell() + this.label.length + this.count;
  }
}
class Plain {
  count = 1;
  label;
  next = null;
  #secret = "s";
  constructor(label) {
    this.label = label;
    this.flag = false;
    this.ratio = 0.5;
    this.rest = [label];
  }
  #tell() {
    return this.#secret;
  }
  get twice() {
    return 2 * this.count;
  }
  set twice(n) {
    this.count = n / 2;
  }
  show() {
    return this.#tell() + this.label.length + this.count;
  }
}
function PackedOld(label) {
  "use class PackedOld { count: int, label: string, next: PackedOld | null, flag: boolean, rare readonly ratio: number | undefined, rare rest }";
  ((this.count = 1),
    (this.label = label),
    (this.next = null),
    (this.flag = false),
    (this.ratio = 0.5),
    (this.rest = [label]));
}
function PlainOld(label) {
  ((this.count = 1),
    (this.label = label),
    (this.next = null),
    (this.flag = false),
    (this.ratio = 0.5),
    (this.rest = [label]));
}
PackedOld.prototype.show = PlainOld.prototype.show = function () {
  return this.label + this.count;
};
function packedLiteral(label) {
  "use struct Entry { count: int, label: string, next: Entry | null, flag: boolean, readonly ratio: number, rest }";
  return { count: 1, label, next: null, flag: false, ratio: 0.5, rest: [label] };
}
const plainLiteral = label => ({ count: 1, label, next: null, flag: false, ratio: 0.5, rest: [label] });

// These have no checks but the first.
function readPacked(o) {
  "use let o: Packed";
  return [o.count + 1, o.label.length, o.next?.label.length, o.flag, o.ratio * 2, typeof o.rest, o.other, o.show()];
}
function readOld(o) {
  "use let o: PackedOld";
  return [o.count + 1, o.label.length, o.next?.label.length, o.flag, o.ratio * 2, typeof o.rest, o.other, o.show()];
}
function readEntry(o) {
  "use let o: Entry";
  return [o.count + 1, o.label.length, o.next?.label.length, o.flag, o.ratio * 2, typeof o.rest, o.other, o.show?.()];
}
const readAny = o => [
  o.count + 1,
  o.label.length,
  o.next?.label.length,
  o.flag,
  o.ratio * 2,
  typeof o.rest,
  o.other,
  o.show?.(),
];
function writePacked(o, key, v) {
  "use let o: Packed";
  if (key === "count") o.count = v;
  else if (key === "label") o.label = v;
  else if (key === "next") o.next = v;
  else if (key === "flag") o.flag = v;
  else if (key === "ratio") o.ratio = v;
  else if (key === "rest") o.rest = v;
  else o[key] = v;
}

class Stamp extends class {
  constructor(o) {
    return o;
  }
} {
  #mark = [7];
  static read = o => #mark in o && o.#mark;
}
class Redefine extends class {
  constructor(o) {
    return o;
  }
} {
  count = "three";
}
/** By the evaluator, and by the engine. */
const evaluated = code => [code, "/* bun:jsc */" + code].map(text => new Function("o", "key", "v", text));
const strictly = evaluated("'use strict'; o[key] = v");
const stores = [
  (o, key, v) => (o[key] = v),
  (o, key, v) => (o instanceof Packed ? writePacked(o, key, v) : void (o[key] = v)),
  (o, key, v) =>
    void (key === "count"
      ? (o.count = v)
      : key === "next"
        ? (o.next = v)
        : key === "show"
          ? (o.show = v)
          : (o.label = v)),
  (o, key, v) => Reflect.set(o, key, v),
  (o, key, v) => Reflect.set({}, key, v, o),
  (o, key, v) => Object.assign(o, { [key]: v }) === o,
  (o, key, v) => Reflect.defineProperty(o, key, { value: v }),
  (o, key, v) =>
    Object.defineProperty(o, key, { value: v, writable: true, enumerable: true, configurable: true }) === o,
  (o, key, v) => Object.defineProperty(o, key, { get: () => v }) === o,
  (o, key, v) => Object.defineProperties(o, { [key]: { value: v, writable: false } }) === o,
  (o, key, v) => o.__defineGetter__(key, () => v),
  (o, key, v) => (new Proxy(o, {})[key] = v),
  (o, key, v) => Object.keys(Object.assign(Object.create(o), { [key]: v })),
  (o, key, v) => ([o[key]] = [v]).length,
  ...strictly,
  ...evaluated("o[key] = v"),
];
const withKey = [
  (o, key) => typeof o[key],
  (o, key) => [key in o, Object.hasOwn(o, key), o.hasOwnProperty(key), o.propertyIsEnumerable(key)],
  (o, key) => Object.getOwnPropertyDescriptor(o, key),
  (o, key) => [typeof o.__lookupGetter__(key), typeof o.__lookupSetter__(key)],
  (o, key) => delete o[key],
  (o, key) => Reflect.deleteProperty(o, key),
  (o, key) => o[key]++,
  (o, key) => typeof Object.create(o)[key],
  (o, key) => typeof Reflect.get(o, key, 1),
  (o, key) => Reflect.defineProperty(o, key, { enumerable: false }),
  ...evaluated("return o[key]").map(f => (o, key) => typeof f(o, key)),
];
/** None of these may be refused. */
const reads = [
  Object.keys,
  Object.values,
  Object.entries,
  Reflect.ownKeys,
  Object.getOwnPropertyDescriptors,
  JSON.stringify,
  structuredClone,
  String,
  inspect,
  Bun.inspect,
  Object.isFrozen,
  Object.isSealed,
  Object.isExtensible,
  o => ({ ...o }),
  o => ({ first: 1, count: 2, ...o, last: 3 }),
  ({ count, ...others }) => [count, others],
  o => Object.assign({}, o),
  o => Object.assign({ label: 1 }, o, o),
  o => JSON.stringify([o, o], null, 1),
  o => JSON.stringify(o, ["label", "count"]),
  o => JSON.stringify(((o.next = o.rest = o), o)),
  o =>
    Object.assign(
      {
        set count(_) {
          o.label = "later";
        },
      },
      o,
    ).label,
  o => JSON.stringify(o, (_, v) => v),
  o => {
    const all = [];
    for (const key in o) all.push(key, o[key]);
    return all;
  },
  o => {
    const all = [];
    for (const key in Object.create(o)) all.push(key);
    return all;
  },
  o => [
    Bun.deepEquals(o, { ...o }),
    Bun.deepEquals(o, { ...o, count: 9 }),
    isDeepStrictEqual(o, o),
    Bun.deepMatch({ count: 1 }, o),
  ],
  (o, make) => [
    isDeepStrictEqual(o, make(o.label)),
    isDeepStrictEqual(o, make("else")),
    Bun.deepEquals(o, make("else"), true),
  ],
  o => [new WeakMap([[o, 1]]).get(o), new Map([[o, 2]]).get(o), new WeakSet([o]).has(o), new WeakRef(o).deref() === o],
  (o, make) =>
    [o, make("other"), o].map(prototype => {
      function Heir() {
        this.own = 1;
      }
      Heir.prototype = prototype;
      return [new Heir(), new Heir()].map(it => [it.label, it.own, it.missing, it instanceof Heir]);
    }),
  o => [Array.isArray(o), types.isProxy(o), [].concat(o).length, [o].flat().length, Object.setPrototypeOf([], o).label],
  o => [
    Object.getOwnPropertySymbols(o),
    Object.getOwnPropertyNames(o),
    Stamp.read(o),
    Object.defineProperty({}, "a", o),
  ],
  o => runInNewContext("JSON.stringify([o, Object.entries(o), o.count++])", { o }),
  o => `${new URLSearchParams(o)}`,
  o => [...new Headers(o)],
  o => Object.setPrototypeOf(o, Object.getPrototypeOf(o)) === o,
  o => [o.twice, o.constructor === Object.getPrototypeOf(o).constructor, o instanceof o.constructor],
  o => ((all = new FinalizationRegistry(() => {})) => (all.register(o, 1, o), all.unregister(o)))(),
  o => runInNewContext("[new WeakMap([[o, 1]]).get(o), new WeakRef(o).deref() === o].join()", { o }),
  ...evaluated("return [new WeakMap([[o, 1]]).get(o), new WeakRef(o).deref() === o]"),
];
/** An instance of a class allows these, and a struct does not. */
const marks = [
  o => [Stamp.read(o), Stamp.read(new Stamp(o)), Object.keys(o), { ...o }, JSON.stringify(o)],
  o => [Object.isSealed(Object.seal(o)), Object.isFrozen(o), o.count++, Object.getOwnPropertyDescriptors(o), { ...o }],
  o => [Object.isExtensible(Object.preventExtensions(o)), o.count++, Object.values(o)],
];
const changes = [
  o => Object.isFrozen(Object.freeze(o)),
  o => Object.setPrototypeOf(o, { other: 1 }).other,
  o => Reflect.setPrototypeOf(o, null),
  o => ((o.__proto__ = { other: 2 }), o.other),
  o => (Error.captureStackTrace(o), typeof o.stack),
  o => [].push.call(o, 1),
  o => new Redefine(o).count,
  o => (new Stamp(o).other = 1),
  o => (Object.seal(o).count = "x"),
  o => (o.twice = 3),
  o => (o.twice = 4),
  o => (o.count = -1 >>> 0),
  o => (o.count = 0 * -o.count),
  o => (o.count += 2 ** 31 - 1),
  o =>
    JSON.parse("[0, 0]", function (key, v) {
      return key === "0" ? void (this[1] = o) : key === "count" ? "x" : v;
    }).length,
  o =>
    Array.from.call(
      function () {
        return o;
      },
      [1],
    ).length,
  o => runInNewContext("count = 'x'; var other = 1", o),
  o => o.show?.call({ ...o }),
  o => o.show?.call(Object.create(o)),
  o => new Proxy(o, {}).show?.(),
  o => new (class extends o.constructor {})("a").label,
  o => Reflect.construct(o.constructor, ["a"], Array).label,
  o => Object.keys(((self = {}) => (o.constructor.call(self, "a"), self))()),
  o => new o.constructor(1).label,
];

const text = v =>
  inspect(v, { depth: 3, breakLength: Infinity })
    .replaceAll("Plain", "Packed")
    .replace(/(\s|\\n|' \+\s*')+/g, " ");
const isRefusal = error => /breaks (the|its) annotation/.test(error?.message);
function outcome(run) {
  try {
    return text(run());
  } catch (error) {
    return isRefusal(error) ? "refused" : error.name;
  }
}
const KEYS = ["count", "label", "next", "flag", "ratio", "rest", "other", "show", 0, Symbol.iterator];
const VALUES = [
  undefined,
  null,
  true,
  7,
  -0,
  1.5,
  2 ** 31,
  NaN,
  "t",
  1n,
  Symbol.iterator,
  { label: 1 },
  [],
  () => 1,
  "itself",
];
let refused = 0;
function main(packed, plain, read) {
  function attempt(act, what, mayBeRefused = true) {
    const [a, b] = [packed, plain].map(make => make("n" + (refused % 3)));
    const found = outcome(() => act(a, packed));
    const wanted = found === "refused" && mayBeRefused ? (refused++, found) : outcome(() => act(b, plain));
    const [after, expected] = [outcome(() => [read(a), readAny(a)]), outcome(() => [readAny(b), readAny(b)])];
    if (found !== wanted || after !== expected) console.log(read.name, what, found, wanted, after, expected);
  }
  for (const act of reads) attempt(act.length === 2 && !act.name ? act : o => act(o), `${act}`, false);
  for (const act of marks) attempt(act, `${act}`, packed === packedLiteral);
  for (const act of changes) attempt(act, `${act}`);
  for (const key of KEYS) {
    for (const act of withKey) attempt(o => act(o, key), `${act} ${String(key)}`);
    for (const act of stores)
      for (const v of VALUES) attempt(o => act(o, key, v === "itself" ? o : v), `${act} ${String(key)} ${text(v)}`);
  }
}
for (let round = 0; round < 2; round++) {
  main(
    label => new Packed(label),
    label => new Plain(label),
    readPacked,
  );
  main(
    label => new PackedOld(label),
    label => new PlainOld(label),
    readOld,
  );
  main(packedLiteral, plainLiteral, readEntry);
}

function mustRefuse(act, what = act) {
  if (outcome(act) !== "refused") console.log(`not refused: ${what}`);
}
for (const act of marks) mustRefuse(() => act(packedLiteral("a")), act);
function writeUnsigned(o, n) {
  "use let o: Packed";
  const unsigned = n >>> 0;
  for (let k = 0; k < 9; k++) o.count = unsigned;
}
for (let n = 1; n < 300; n++) {
  writeUnsigned(new Packed("a"), n);
  mustRefuse(() => writeUnsigned(new Packed("a"), -n));
  mustRefuse(() => writePacked(new Packed("a"), "ratio", n));
}
for (const { prototype } of [Packed, PackedOld]) {
  for (const act of stores.toSpliced(12, 1))
    for (const key of ["show", "other", 0]) mustRefuse(() => act(prototype, key, () => 1), `${act} ${key}`);
  for (const act of [p => delete p.show, p => Object.setPrototypeOf(p, null), Error.captureStackTrace])
    mustRefuse(() => act(prototype), act);
}
for (const v of [
  ...VALUES,
  new Plain("a"),
  packedLiteral("a"),
  Packed.prototype,
  Object.create(new Packed("a")),
  new Proxy(new Packed("a"), {}),
])
  mustRefuse(() => readPacked(v));

class Vault {
  constructor() {
    "use class Vault { private readonly items: object, private size: int }";
    this.items = [];
    this.size = 0;
  }
  add(item) {
    return (this.items.push({ item }), this.items[this.size++].item);
  }
}
const vault = new Vault();
for (const act of [
  o => o.items,
  o => (o.size = 5),
  o => ({ ...o }),
  JSON.stringify,
  Object.values,
  structuredClone,
  o => delete o.items,
  ...strictly.map(f => o => f(o, "size", 1)),
])
  mustRefuse(() => act(vault), act);
mustRefuse(() => new Vault().size);
mustRefuse(() => Object.getOwnPropertyDescriptor(vault, "items").get.call(vault));
console.log(readPacked(new Packed("abc")).join(), vault.add(3), Object.keys(vault).join(), refused > 1000);
