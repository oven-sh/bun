import { fresh, steps, table } from "../shortcuts/show.mjs";
import { KEYS, SUBJECTS, symbol, twice } from "./subjects.mjs";

const { hasOwnProperty, isPrototypeOf, propertyIsEnumerable, toString } = Object.prototype;
const ofEach = (name, f, ...rest) => table(name, (make, a, b) => twice(() => f(make(), a, b)), SUBJECTS, ...rest);
const attributes = d => d && Object.entries(d).map(([k, v]) => k + (typeof v === "boolean" ? +v : typeof v)) + "";
const described = o =>
  Object(o) === o
    ? Reflect.ownKeys(o)
        .filter(key => !/^(stack|line|column|sourceURL|original.*)$/.test(String(key)))
        .map(key => String(key) + ":" + attributes(Reflect.getOwnPropertyDescriptor(o, key)))
        .reduce((hash, text) => [...text].reduce((n, c) => (n * 31 + c.charCodeAt()) | 0, hash), 0)
    : typeof o;
const names = list => list.map(String).filter(key => !/^(line|column|sourceURL|original.*)$/.test(key)) + "";

ofEach("own", (o, key) => [hasOwnProperty.call(o, key), Object.hasOwn(o, key)] + "", KEYS);
ofEach("in", (o, key) => [Reflect.has(o, key), key in o] + "", KEYS);
ofEach("listed", (o, key) => propertyIsEnumerable.call(o, key), KEYS);
ofEach("descriptor", (o, key) => attributes(Object.getOwnPropertyDescriptor(o, key)), KEYS);
ofEach("descriptors", o => described(Object.create(null, Object.getOwnPropertyDescriptors(o))));
ofEach("get", (o, key) => typeof Reflect.get(o, key), KEYS);
ofEach("set", (o, key) => [Reflect.set(o, key, 3), o[key] === 3, described(o)] + "", KEYS);
ofEach("delete", (o, key) => [Reflect.deleteProperty(o, key), described(o)] + "", KEYS);
const DESCRIPTORS = [{}, { value: 1, enumerable: true }, { value: 1, writable: 1 }, { get() {}, configurable: true }];
ofEach("define", (o, key, d) => [Reflect.defineProperty(o, key, d), described(o)] + "", KEYS, DESCRIPTORS);
ofEach("define all", (o, d) => described(Object.defineProperties(o, { b: d, added: d })), [...DESCRIPTORS, 1]);
ofEach("keys", o => names(Object.keys(o)) + Object.keys(o).length + Object.values(o).map(x => typeof x));
ofEach("names", o => names(Object.getOwnPropertyNames(o)));
ofEach("symbols", o => names(Object.getOwnPropertySymbols(o)));
ofEach("own keys", o => names(Reflect.ownKeys(o)));
ofEach("first", o => {
  for (const key in o) return key;
});
ofEach("tag", o => toString.call(o));
ofEach(
  "new tag",
  (o, value) => toString.call(o) + toString.call(Object.defineProperty(o, Symbol.toStringTag, { value })),
  ["Mine", fresh("Made"), "", 1, undefined],
);
const PROTOTYPES = [null, Object.prototype, Array.prototype, Function.prototype, String.prototype, { inherited: 1 }, 1];
ofEach("prototype", o => [Object.getPrototypeOf(o), o.__proto__].map(p => PROTOTYPES.indexOf(p)) + "");
ofEach("reflected prototype", o => PROTOTYPES.indexOf(Reflect.getPrototypeOf(o)));
ofEach("is prototype", (o, p) => isPrototypeOf.call(p, o), PROTOTYPES);
ofEach("new prototype", (o, p) => [Object.getPrototypeOf(Object.setPrototypeOf(o, p)) === p, o.inherited], PROTOTYPES);
table("cycle", (o = {}) => Object.setPrototypeOf(o, Object.create(o)), [undefined]);
ofEach(
  "restrict",
  (o, first, second) => [Object.isFrozen(o), described(second(first(o))), Object.isFrozen(o), Object.isExtensible(o)],
  ...Array(2).fill([Object.freeze, Object.seal, Object.preventExtensions]),
);
ofEach("assign", (o, make) => described(Object.assign(o, make(), null, { last: 1 })), SUBJECTS.slice(0, 16));
ofEach("spread", (o, key) => [described((o = { ...o, [key]: 1 })), Object.keys(o).every(k => fresh(k) in o)], KEYS);
ofEach("rest", (o, key) => (({ [key]: first, b, ...rest }) => described(rest))(o), KEYS);
ofEach("wrap", o => [typeof (o = Object(o)), described(o), toString.call(o)]);
table(
  "wrappers",
  (C, x) => twice(() => [described(new C(x)), new C(x).valueOf(), new C(x)[17], new C(x).length]),
  [String, Number],
  ["", "ab", "a text that is rather long", "あ", 1.5, null],
);

// What a dictionary has been found to be does not outlast a change.
const CHANGES = [
  o => (o[symbol] = 1),
  o => (o[5] = 1),
  o => (o[4e9] = 1),
  o => (o.more = 1),
  o => delete o.k1,
  o => Object.defineProperty(o, "k1", { enumerable: false }),
  o => Object.defineProperty(o, "k1", { get: () => steps.push("get") }),
  o => Object.defineProperty(o, "more", { value: 1 }),
  Object.freeze,
];
const contents = o => [Object.keys(o).length, names(Reflect.ownKeys(o)), Object.values(o).length, described({ ...o })];
ofEach("changed", (o, change) => contents(o) + (change(o), contents(o)), CHANGES);

table("literal", key => described({ [key]: 1 }) + ":" + described({ get [key]() {} }), KEYS);
table("from a map", key => described(Object.fromEntries(new Map([[key, 1]]))), KEYS);

// A delete that comes again and again leaves a gap in a shared shape.
function withGap(key) {
  const o = { first: 1, second: 2, third: 3, fourth: 4 };
  return (delete o[key], o);
}
function useGap(key) {
  for (let n = 0; n < 2000; n++) withGap(key);
  const { ["fourth".trim()]: last, ...rest } = withGap(key);
  return JSON.stringify([
    Object.keys(withGap(key)).length,
    [Object.values, Reflect.ownKeys, Object.getOwnPropertyDescriptors].map(f => f(withGap(key))),
    [rest, ...[{}, Object.create({}), withGap("third")].map(o => Object.assign(o, withGap(key)))].map(described),
    [{ ...withGap(key) }, withGap(key), withGap("third")].map(o => Bun.deepEquals(o, withGap(key), true)),
  ]);
}
table("gaps", useGap, ["first", "second", "third"]);

const logging = key => ({ set: () => steps.push(String(key)) });
table(
  "symbols come last",
  a => Object.assign(Object.defineProperties({}, { a, [symbol]: logging(symbol) }), { [symbol]: 1, a: 2 }) && 0,
  [logging("a"), { value: 1 }],
);
Object.prototype.Infinity = 1;
table("below a typed array", f => f(Object.create(new Uint8Array(2)), "Infinity"), [Reflect.get, Reflect.has]);
delete Object.prototype.Infinity;

// Indices in any order, also those that are there already or have a setter above.
table(
  "indices",
  (make, index, above) => {
    const [proto, o] = [Object.create(null), make()];
    Object.setPrototypeOf(o, dictionary(70, proto));
    for (let n = 0; n < 300; n++) {
      if (n === 40) Object.defineProperty(proto, above, { set: x => steps.push(x) });
      if (n === 50) [o["70"], o.name] = [-1, delete o[45]];
      o[index(n)] = n;
    }
    return [described(o), JSON.stringify(Object.entries(o)), Object.values(o) + "", Object.keys(o) + ""];
  },
  [() => ({}), () => dictionary(20), () => []],
  [n => n, n => 3 * n, n => 300 - n, n => n % 80, n => n - 100, n => n * 2e7],
  [30, 90, 120],
);
table(
  "registered",
  name => {
    for (let n = 0; n < 100; n++) if (Symbol.for(name) !== Symbol.for(fresh(String(name)))) return n;
    return Symbol.keyFor(Symbol.for(name));
  },
  [...KEYS, "", "toString", ...Array.from({ length: 1100 }, (_, n) => "s" + n)],
);

class Made {
  constructor(...given) {
    this.given = given.length + ":" + given + new.target.name;
  }
}
function Plain(a) {
  this.a = a;
}
const CONSTRUCTORS = [Made, class Heir extends Made {}, Plain, Array, () => {}, undefined];
const LISTS = [[], [1, , 3], [1, 2, 3, 4, 5, 6], Array(20).fill(1), { length: 1, 0: 2 }, undefined];
const shown = o => [o.constructor.name, { ...o }];
table("construct", (C, list) => shown(Reflect.construct(C, list)), CONSTRUCTORS, LISTS);
table("construct for", (C, list, D) => shown(Reflect.construct(C, list, D)), CONSTRUCTORS, LISTS, CONSTRUCTORS);

const POLLUTIONS = [{ set: x => steps.push(x) }, { value: "Fixed" }, { value: true, writable: true }];
table(
  "polluted",
  (key, d) => {
    const run = () => [
      attributes(Object.getOwnPropertyDescriptor(Object.defineProperty({}, "a", { value: 1 }), "a")),
      toString.call({}),
      Object.assign({}, { a: 1 }),
    ];
    twice(run);
    Object.defineProperty(Object.prototype, key, { ...d, configurable: true });
    try {
      return run();
    } finally {
      delete Object.prototype[key];
    }
  },
  ["a", "enumerable", Symbol.toStringTag],
  POLLUTIONS,
);
