// Typed arrays and buffers that are detached, extended or given odd arguments.
const one = process.argv.length - 1;
let log = "";
const note = text => void (log += ` ${text}`);
function show(x) {
  if (x instanceof ArrayBuffer) return `${x.constructor.name} ${x.byteLength}`;
  if (x instanceof DataView) return `view ${x.byteOffset} ${x.byteLength}`;
  if (ArrayBuffer.isView(x)) return `${x.constructor?.name}[${Object.values(x).filter(v => typeof v === "number")}]`;
  return x?.next ? [...x].join(";") : Array.isArray(x) ? x.map(show).join() : String(x);
}
function attempt(name, f, subject) {
  log = "";
  let result;
  try {
    result = show(f(subject));
  } catch (error) {
    result = process.argv[2] ? `${error}` : error.name;
  }
  console.log(`${name} ${result} ${subject instanceof DataView || show(subject)}${log}`);
}
class Heir extends Int16Array {
  constructor(...args) {
    super(...args);
    note(`new ${show(args)}`);
  }
}
class Liar extends Int16Array {
  get length() {
    return (note("length"), 100);
  }
}
const plain = () => Int16Array.of(9, 3, one, 2).subarray(1);
const detach = view => (view.buffer.detached || view.buffer.transfer(), view);
const withSpecies = C => () => Object.assign(plain(), { constructor: { [Symbol.species]: C } });
const views = {
  plain,
  empty: () => new Int16Array(0),
  buffer: () => Buffer.from([3, one, 2]),
  detached: () => detach(plain()),
  heir: () => new Heir([3, one, 2]),
  liar: () => new Liar([3, one, 2]),
  own: () => Object.defineProperty(plain(), "length", { value: 1 }),
  steps: () =>
    Object.assign(plain(), {
      *[Symbol.iterator]() {
        yield 7;
      },
    }),
  other: withSpecies(Uint8Array),
  none: withSpecies(null),
  short: withSpecies(function () {
    return new Int16Array(1);
  }),
  wrong: withSpecies(Array),
};
const visit = (x, i) => (note(`${x}@${i}`), x === one);
const detaches = (view, n) => ({ valueOf: () => (detach(view), n), toString: () => (detach(view), "-") });
const walks = [() => [visit], v => [(x, i) => (detach(v), visit(x, i))], () => []];
const ranges = [() => [], () => [1], () => [-2, 2], v => [detaches(v, 1), 2], v => [1, detaches(v, 0)]];
const searches = [() => [one], v => [undefined, detaches(v, 1)]];
const none = [() => []];
const orders = [...none, () => [(a, b) => b - a], v => [(a, b) => (detach(v), b - a)], () => [1]];
// prettier-ignore
const methods = {
  forEach: walks, some: walks, every: walks, map: walks, filter: walks, find: walks, findIndex: walks, findLast: walks, findLastIndex: walks, reduce: walks,
  reduceRight: walks, indexOf: searches, lastIndexOf: searches, includes: searches, at: ranges, slice: ranges, subarray: ranges, with: ranges, fill: ranges,
  copyWithin: ranges, reverse: none, toReversed: none, sort: orders, toSorted: orders, join: ranges, keys: none, values: none, entries: none,
  set: [() => [[7], 1], () => [[7], -1], () => ["12"], () => [views.liar()], () => [views.detached()], v => [[detaches(v, 1), 2]], () => [{}], () => []],
};
for (const kind in views) {
  for (const name in methods)
    methods[name].forEach((args, n) =>
      attempt(`${kind} ${name} ${n}`, v => Int16Array.prototype[name].apply(v, args(v)), views[kind]()),
    );
  [
    v => [v.length, v.byteLength, v.byteOffset, v[0], 0 in v],
    v => [...v],
    ([a, b]) => [a, b],
    v => Array.from(v),
    v => new Float32Array(v),
    v => Uint8Array.from(v),
    v => Heir.from(v, x => -x),
    v => Math.max.apply(null, v),
    v => {
      for (const x of v) (note(x), detach(v));
    },
    v => new Uint8Array(v.buffer, 0, 0),
    v => new DataView(v.buffer, 0, 0),
    v => v.buffer.slice(0, 0),
  ].forEach((f, n) => attempt(`${kind} ${n}`, f, views[kind]()));
}
class Store extends ArrayBuffer {}
const sizes = [undefined, -one, 1, 2, 2.5, "4", 8, 10, 2 ** 40, 2 ** 53];
for (const a of sizes) {
  for (const C of [Int16Array, ArrayBuffer]) attempt(`new ${C.name} ${a}`, () => new C(a));
  attempt(`slice ${a}`, () => new Store(8).slice(a));
  attempt(`get ${a}`, v => [v.setInt16(a, 258), v.getUint8(a)], new DataView(new ArrayBuffer(8), 2));
  for (const b of sizes)
    for (const C of [Int16Array, DataView]) attempt(`${C.name} ${a} ${b}`, () => new C(new ArrayBuffer(8), a, b));
}
for (const f of [v => v.byteLength, v => v.byteOffset, v => v.getInt8(0), v => v.setInt8(-1, 0), v => v.buffer])
  attempt("detached view", f, detach(new DataView(new ArrayBuffer(8), 2)));
for (const C of [Int16Array, ArrayBuffer, DataView]) attempt("call", () => C(new ArrayBuffer(2)));
