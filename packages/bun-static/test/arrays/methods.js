// Every method of arrays on every kind of receiver, with what it does to that receiver.
const one = process.argv.length - 1;
let log = "";
const note = text => void (log += ` ${text}`);
const targets = new Map();
function show(x, depth = 0) {
  x = targets.get(x) ?? x;
  if (Object(x) !== x) return Object.is(x, -0) ? "-0" : String(x);
  if (typeof x === "function" || depth > 2) return typeof x;
  if (Object.prototype.toString.call(x) === "[object Array Iterator]") return show(x.next(), 1) + show(x.next(), 1);
  const keys = Object.keys(x);
  let text = `${x instanceof Heir ? "heir" : ""}[${Object.getOwnPropertyDescriptor(x, "length")?.value}`;
  for (let i = 0; i < keys.length; i++)
    text += ` ${keys[i]}:${show(Object.getOwnPropertyDescriptor(x, keys[i]).value, depth + 1)}`;
  return text + "]";
}
const spy = name => ({
  get: () => (note(`get ${name}`), name),
  set: x => note(`set ${name} ${show(x)}`),
  configurable: true,
});
function traced(target) {
  const handler = {};
  for (const trap of ["get", "set", "has", "deleteProperty"])
    handler[trap] = (o, key, value) => (
      note(`${trap}:${String(key)}`),
      trap === "set" ? Reflect.set(o, key, value) : Reflect[trap](o, key)
    );
  const proxy = new Proxy(target, handler);
  return (targets.set(proxy, target), proxy);
}
class Heir extends Array {}
function list() {
  return arguments;
}
const holey = () => [3, , one, [2, , 4], undefined, ,];
const receivers = {
  empty: () => [],
  dense: () => [3, one, 2],
  holey,
  frozen: () => Object.freeze(holey()),
  frozenEmpty: () => Object.freeze([]),
  sealed: () => Object.seal([3, one, 2]),
  closed: () => Object.preventExtensions(holey()),
  fixed: () => Object.defineProperty([3, one, 2], "length", { writable: false }),
  accessor: () => Object.defineProperty(holey(), 1, spy("own")),
  permanent: () => Object.defineProperty(holey(), 2, { configurable: false }),
  inherits: () => Object.setPrototypeOf(holey(), Object.create(Array.prototype, { 1: spy("above"), 6: spy("past") })),
  orphan: () => Object.setPrototypeOf(holey(), null),
  heir: () => Heir.of(3, one, 2),
  species: () =>
    Object.assign(holey(), {
      constructor: {
        [Symbol.species]: function (n) {
          this.made = n;
        },
      },
    }),
  noSpecies: () => Object.assign(holey(), { constructor: 1 }),
  sparse: () => Object.assign(holey(), { 140000: 5, 139998: 6 }),
  like: () => ({ 0: 3, 2: one, length: "3.5" }),
  proxy: () => traced(holey()),
  args: () => list(3, one, 2),
  cutArgs: () => Object.assign(list(3, one, 2), { length: 2, 5: 7 }),
  text: () => "cab",
  typed: () => Int8Array.of(3, one, 2),
};
const visit = (x, i) => (i < 9 && note(`${show(x)}@${i}`), x === one ? [x, , i] : 0);
const meddles = change => (x, i, o) => (i || change(o), visit(x, i));
const cuts = (o, n) => ({ valueOf: () => (note("valueOf"), Reflect.set(Object(o), "length", 2), n) });
const walks = [
  () => [visit],
  () => [meddles(o => Reflect.set(o, "length", 2))],
  () => [meddles(o => Reflect.defineProperty(o, 2, spy("late")))],
  () => [one],
];
const ranges = [() => [], () => [1], () => [-3, 2, 8], () => [1, 0, 8, 9], o => [cuts(o, 1), 3]];
const searches = [() => [one], () => [], () => [5, -1], o => [undefined, cuts(o, 1)]];
const sums = [() => [(a, x, i) => `${show(a)}+${show(x)}@${i}`], () => [(a, x) => a + 1, 0]];
const none = [() => []];
const adds = [...none, () => [7], () => [[7, , 8], receivers.accessor()]];
const orders = [...none, () => [(a, b) => (show(a) < show(b) ? 1 : -1)], () => [null]];
// prettier-ignore
const methods = {
  forEach: walks, some: walks, every: walks, map: walks, filter: walks, flatMap: walks, find: walks, findIndex: walks, findLast: walks, findLastIndex: walks,
  reduce: sums, reduceRight: sums, indexOf: searches, lastIndexOf: searches, includes: searches, at: ranges, slice: ranges, splice: ranges, toSpliced: ranges,
  with: ranges, fill: ranges, copyWithin: ranges, flat: none, push: adds, unshift: adds, concat: adds, pop: none, shift: none, reverse: none, toReversed: none,
  sort: orders, toSorted: orders, join: [() => [""]], toString: none, keys: none, values: none, entries: none,
};
function attempt(name, f, o) {
  log = "";
  let result;
  try {
    result = show(f(o));
  } catch (error) {
    result = process.argv[2] ? `${error}` : error.name;
  }
  console.log(`${name} ${result} ${show(o)}${log}`);
}
function all(kinds) {
  for (const kind of kinds) {
    for (const name in methods)
      if (kind !== "sparse" || !/^(to|with|fill)/.test(name))
        methods[name].forEach((args, n) =>
          attempt(`${kind} ${name} ${n}`, o => Array.prototype[name].apply(o, args(o)), receivers[kind]()),
        );
    [
      o => [...o].length,
      o => list.apply(null, o).length,
      o => Heir.from(o).slice(0, 7),
      o => Array.from(o, String).slice(0, 7),
      o => JSON.stringify(o).slice(-60),
      o => new Float64Array(o).slice(0, 7),
      ([a, b, ...c]) => [a, b, c.length],
      o => [0].concat(o),
      o => [[o]].flat(3),
      o => [(o[1] = 9), (o[6] = 8), o.length],
      o => [(o.length = 1), o.length, 2 in o],
      o => [(o.length = 2 ** 32 - 1), o.length, o[2]],
      o => [(o[2 ** 32 - 2] = 1), (o[2 ** 32 - 1] = 2), o.length, (o.length = 9)],
      o => [delete o.length, o.length],
      o => {
        let n = 0;
        for (const x of o) n++ ? n < 9 && note(show(x)) : Reflect.defineProperty(o, 2, spy("late"));
        return n;
      },
      o => {
        let n = 0;
        for (const x of o) n++ || (o[150000] = 1);
        return n;
      },
    ].forEach((f, n) => (kind !== "proxy" || n < 15) && attempt(`${kind} ${n}`, f, receivers[kind]()));
  }
}
all(Object.keys(receivers));

const backward = [];
for (let i = 300000; i--;) backward[i] = i;
console.log(
  backward.length,
  backward.reduce((a, b) => a + b),
  backward.push(1),
  backward.indexOf(299999),
);

Object.defineProperty(Heir.prototype, 3, spy("heir"));
all(["heir"]);
Object.defineProperty(Object.prototype, 5, spy("everywhere"));
all(["holey", "args"]);
delete Object.prototype[5];
const steps = Object.getPrototypeOf([].values());
const { next } = steps;
const iterations = o => {
  const [a] = o;
  for (const x of o) note(x);
  return [a, ...o, Math.max(...o), new Set(o).size, Math.max.apply(0, o)];
};
steps.next = function () {
  return (next.call(this), next.call(this));
};
attempt("next", iterations, [one, 2, 3, 4]);
attempt("next of a view", iterations, Uint8Array.of(one, 2, 3, 4));
steps.next = next;
Array.prototype[Symbol.iterator] = function* () {
  yield 7;
};
attempt("iterator", iterations, [one, 2]);
