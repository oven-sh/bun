// Clones of random graphs.
let seed = process.argv.length;
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const pick = list => list[below(list.length)];
class Point {
  #hidden = 1;
  constructor(x, y) {
    ((this.x = x), (this.y = y));
  }
  get hidden() {
    return this.#hidden;
  }
}
class Vector {
  constructor(x, y) {
    ((this.x = x), (this.y = y));
  }
}
class Named extends Vector {
  name = "n" + below(9);
}
class List extends Array {}
class Table extends Map {}
const KEYS = ["a", "b", "length", "7", "0", "-1", "__proto__", "constructor", "é", "a long key " + seed];
const PRIMITIVES = [
  0,
  -0,
  1.5,
  NaN,
  2 ** 40,
  7n,
  2n ** 70n,
  "",
  "text",
  "日本語",
  "x".repeat(300),
  true,
  null,
  undefined,
];

function graph(size) {
  const made = [];
  const next = () => (size-- > 0 ? object() : below(3) ? pick(PRIMITIVES) : pick(made));
  const value = () => (below(2) ? next() : below(4) ? pick(PRIMITIVES) : pick(made));
  const some = () => Array.from({ length: pick([0, 1, 2, 3, 9]) }, value);
  const makers = [
    some,
    () => ({ id: below(99), inner: next() }),
    () => ({ from: { x: below(9), y: 0.5 }, to: new Vector(1.5, below(9)), rest: next() }),
    () => Object.fromEntries(some().map(x => [pick(KEYS), x])),
    () => Object.fromEntries(Array.from({ length: below(9) ? 2 : 200 }, (_, n) => ["k" + n, n])),
    () => new (pick([Point, Vector, Named]))(value(), next()),
    () => Object.assign(Object.create(pick([null, { inherited: 1 }, Vector.prototype])), { own: next() }),
    () => pick([Object.freeze, Object.seal, Object.preventExtensions])(pick([{ a: value() }, [next()]])),
    () => Object.defineProperty({ a: next(), [Symbol.iterator]: 1 }, "unlisted", { value: {} }),
    (o = { a: 1, b: value(), c: next() }) => (delete o[pick(["a", "b", "c"])], o),
    () => pick([[value(), , next(), ,], Object.assign([value()], { extra: value() }), List.of(value())]),
    () => new (pick([Map, Table]))(some().map(x => [value(), x])),
    () => new Set(some()),
    () => pick([new Date(below(1e6)), /a/g, Uint8Array.of(below(9)), new ArrayBuffer(2)]),
  ];
  const object = (o = pick(makers)()) => (made.push(o), o);
  const root = [];
  while (size > 0) root.push(next());
  for (const o of made) if (Object.hasOwn(o, "id") && !below(3)) o.back = pick(made);
  return root.length > 1 ? root : root[0];
}
/** Each object is spelled once, and has a number from then on. */
function describe(root, numbers = new Map()) {
  const nameOf = x =>
    Object(x) !== x
      ? typeof x + (Object.is(x, -0) ? "-0" : String(x))
      : "#" + (numbers.get(x) ?? numbers.set(x, numbers.size).size - 1);
  const lines = [nameOf(root)];
  const PROTOTYPES = [Object, Array, Map, Set, Date, RegExp, Uint8Array, ArrayBuffer].map(C => C.prototype);
  for (const o of numbers.keys()) {
    lines.push(PROTOTYPES.indexOf(Object.getPrototypeOf(o)), Object.isExtensible(o), o instanceof Date && +o);
    for (const key of Reflect.ownKeys(o))
      lines.push(String(key), Object.values(Object.getOwnPropertyDescriptor(o, key)).map(nameOf));
    if (o instanceof Map || o instanceof Set) for (const entry of o.entries()) lines.push(entry.map(nameOf));
  }
  let hash = 0;
  for (const c of lines.join()) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return `${numbers.size} ${hash}`;
}
function check(original) {
  const [copy, originals, copies] = [structuredClone(original), new Map(), new Map()];
  console.log(
    describe(copy, copies),
    describe(original, originals),
    [...copies.keys()].some(o => originals.has(o)),
  );
}

for (let n = 0; n < 300; n++) check(graph(1 + (n % 40)));
check(graph(5000));
for (const link of [next => ({ next }), next => [next], next => new Vector(next, next)]) {
  let chain = null;
  for (let n = 0; n < 3000; n++) chain = link(chain);
  check(chain);
}
// What a failed clone has met is of no use to the next.
const met = Array.from({ length: 100 }, (_, id) => ({ id }));
for (const last of [() => {}, Symbol(), new WeakMap(), new Proxy({}, {}), new (class extends Promise {})(() => {})]) {
  try {
    console.log(structuredClone([met, new Vector(1, last)]).length);
  } catch (error) {
    console.log(error.name);
  }
  (met[0].id++, check(met));
}
// A getter may clone too.
check([
  met,
  {
    get inner() {
      return structuredClone(met);
    },
  },
  met,
]);
const pair = [new Vector(1, 2), new Named(3, 4)];
check(pair);
Object.setPrototypeOf(Vector.prototype, Map.prototype);
check(pair.map(o => ({ ...structuredClone([o])[0] })));
