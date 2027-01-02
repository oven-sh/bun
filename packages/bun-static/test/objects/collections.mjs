import { isDeepStrictEqual } from "node:util";
import { fresh, noisy, steps, table } from "../shortcuts/show.mjs";
import { dictionary, SUBJECTS } from "./subjects.mjs";

const range = (length, f = n => n) => Array.from({ length }, (_, n) => f(n));
const digest = list => [...JSON.stringify(list)].reduce((hash, c) => (hash * 31 + c.charCodeAt()) | 0, 0);
const LENGTHS = [0, 1, 2, 3, 7, 8, 9, 30, 64, 65, 200, 1500];

const ORDERS = [n => n, n => -n, n => (n * 7919) % 1009, n => n % 3, n => n % 100, n => (n % 50 ? n : -n), n => n ^ 96];
const ANSWERS = [
  d => d,
  d => d > 0,
  d => d < 0,
  d => "" + d,
  d => ({ valueOf: () => d }),
  () => -1,
  () => {},
  d => d % 3,
];
for (const method of ["sort", "toSorted"]) {
  table(
    method,
    (length, order, answer) => {
      let asked = 0;
      const sorted = range(length, n => ({ n, rank: order(n) }))[method](
        (a, b) => ((asked = (asked * 31 + a.n * 7 + b.n) | 0), answer(a.rank - b.rank)),
      );
      return [asked, digest(sorted.map(x => x.n))];
    },
    LENGTHS,
    ORDERS,
    ANSWERS,
  );
  table(
    "disturbed " + method,
    (disturb, length) => {
      const list = range(length, n => [(n * 7919) % 1009]);
      try {
        steps.push(digest(list[method]((a, b) => (--length === 1 && disturb(list)) || a[0] - b[0])));
      } catch (error) {
        steps.push(error.name);
      }
      return digest(list);
    },
    [list => (list.length = 0), list => void list.push(1), list => void Object.freeze(list), () => null.a, Symbol],
    [3, 100],
  );
}
table("frames", method => ([2, 1][method](() => steps.push(new Error().stack.includes("at " + method + " ("))), 0), [
  "sort",
  "toSorted",
  "reduceRight",
]);

table(
  "splice",
  (length, from, count) =>
    [0, 1, 2, 3, 40].map(added => {
      const list = range(length, n => [n]);
      const taken = range(3, () => list.splice(from, count, ...range(added, n => ({ n }))));
      return (list.push(1), list.unshift(2), digest([taken, list]));
    }),
  [0, 3, 30, 200, 3000],
  [0, 1, 20, 150, -1, -200],
  [0, 1, 2, 5, 100, undefined],
);
const LISTS = [
  () => [],
  () => [1, 2.5, -0, NaN],
  () => ["a", , null, undefined, true],
  () => [, , 1, ,],
  () => [1, [2], noisy("item", 3)],
  () => [1, 2n],
  () => [Symbol()],
  () => range(50),
  () => Object.freeze([1, 2]),
  () => Object.assign([1, 2], { start: 1 }),
  () => Object.assign([1, 2], { constructor: { [Symbol.species]: Object } }),
  () => Object.assign([1, 2], { [Symbol.iterator]: () => [3].values() }),
  () =>
    (function () {
      return arguments;
    })(1, 2, 3),
  () =>
    (function () {
      return (delete arguments[1], (arguments.length = 2), arguments);
    })(1, 2, 3),
];
const VALUES = [undefined, 0, 1, -1, 41, 49, NaN, "-", null];
const { concat, reduceRight } = Array.prototype;
for (const method of ["fill", "slice", "join", "includes", "indexOf"])
  table(
    method,
    (make, a, b) => digest(Object.entries([][method].call(make(), a, b)).map(String)),
    LISTS.filter((_, n) => n !== 6),
    VALUES,
    VALUES,
  );
for (const method of ["join", "includes", "indexOf"])
  table(method, (make, a) => [][method].call(make(), a), LISTS, VALUES);
table("map", make => [[].map.call(make(), x => x), [0, ...make()]], LISTS);
table("keys", make => [...[].keys.call(make())], LISTS);
table("concat", (a, b) => Object.keys(concat.call(a(), 1, b(), a(), {})) + "", LISTS, LISTS);
table(
  "reduceRight",
  (make, rest) => reduceRight.call(make(), (all, x, n) => String(all) + typeof x + n, ...rest),
  LISTS,
  [[], [""]],
);

const KINDS = [n => n, n => "k" + n, n => "あ" + n, n => "a key that is longer than a word " + n];
const SETS = [0, 1, 5, 8, 9, 16, 40].flatMap(size => [
  key => new Set(range(size, key)),
  key => (set => (set.delete(key(0)), set))(new Set(range(size, n => key(2 * (size - n - 1))))),
]);
const METHODS = "union intersection difference symmetricDifference isSubsetOf isSupersetOf isDisjointFrom".split(" ");
const members = (set, key) => (set.has ? digest([...set, set.size, range(50, n => set.has(key(n)))]) : set);
for (const method of METHODS) table(method, (a, b, key) => members(a(key)[method](b(key)), key), SETS, SETS, KINDS);
table("copy", (make, key) => members(new Set(make(key)).add(key(49)), key), SETS, KINDS);
table(
  "maps",
  (make, key) => {
    const map = new Map(new Map([...make(key)].map((x, n) => [x, n])));
    return digest([range(50, n => map.get(key(n))), Object.fromEntries(map)]);
  },
  SETS,
  KINDS,
);
table(
  "changed set",
  ([holder, key], method) => {
    const [old, a, b] = [Object.getOwnPropertyDescriptor(holder, key), new Set([1, 2]), new Set([2, 3])];
    const counted = function (x) {
      return ((steps[steps.length] = key), old.value.call(this, x));
    };
    Object.defineProperty(holder, key, { value: counted });
    const result = a[method](b);
    return (Object.defineProperty(holder, key, old), members(result, KINDS[0]));
  },
  ["has", "keys"].map(key => [Set.prototype, key]),
  METHODS,
);
// An iterator that has not begun, and one that has ended.
table(
  "cursors",
  (make, change, wasIterated) => {
    const set = make(KINDS[0]);
    if (wasIterated) for (const _ of set);
    const [waiting, ended] = [set.values(), set.values()];
    for (const _ of ended);
    change(set);
    for (const item of waiting) steps.push(item);
    for (const item of ended) steps.push(item);
    set.forEach((item, key) => steps.push(item + key) === 50 && change(set));
  },
  SETS,
  [set => set.add(99), set => (set.clear(), set.add(99)), set => range(200, n => (set.delete(n), set.add(n + 100)))],
  [false, true],
);

const DATA = [
  ...SUBJECTS.filter((_, n) => n !== 13),
  ...[0, -0, NaN].map(x => () => x),
  () => fresh("ab"),
  () => ({ b: fresh("two"), a: 1 }),
  () => ({ a: 1, b: undefined }),
  () => ({ a: 1, c: undefined }),
  () => ({ a: 1 }),
  () => ({ constructor: 1 }),
  () => ({ ...dictionary(70), k5: 0 }),
  () => [1, undefined, 3],
  () => [1],
  () => (o => (o.a = o))({}),
];
table(
  "equal",
  (first, second, wrap) => {
    const [a, b] = [wrap(first()), wrap(second())];
    return [Bun.deepEquals(a, b), Bun.deepEquals(a, b, true), isDeepStrictEqual(a, b)].map(Number).join("");
  },
  DATA,
  DATA,
  [x => x, x => [{ x }]],
);
const cycle = [];
cycle.push(cycle);
table("cycles", Bun.deepEquals, ...Array(2).fill([cycle, [cycle], [[cycle]]]), [false, true]);
