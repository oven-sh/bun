// Random data, most of it plain. Both tiers run this, so it has to be one function. The guests are objects of the other tier.
export default function generate(seed, guests, log) {
  let state = seed * 7919 + 13;
  const below = n => ((state = (Math.imul(state, 1103515245) + 12345) | 0) >>> 8) % n;
  const pick = list => list[below(list.length)];
  const made = [];
  const rarity = pick([4, 20, 100, 1e6]);
  const unusual = depth => (below(2) ? pick(odd)(depth + 1) : value(depth));
  const key = () =>
    pick(["a", "b", "id", "name", "length", "0", "7", "4294967295", "é", "☃", 'q"\n', "", "k" + below(90)]);
  const text = () => pick(["", "x", 'a"b\\', "\n", "é", "☃", "\ud800", "😀", "$&"]).repeat(pick([1, 1, 3, 70, 300]));
  const leaf = () => pick([null, undefined, true, false, -0, NaN, 1e21, below(99), below(99) / 7, text(), text()]);
  // Code that runs in the middle may change what comes later.
  function meddle(what) {
    log(what);
    const o = pick(made);
    if (Array.isArray(o)) below(2) ? Reflect.set(o, o.length, 1) : Reflect.set(o, "length", o.length >> 1);
    else if (o) below(2) ? Reflect.set(o, key(), 2) : Reflect.deleteProperty(o, Object.keys(o)[0]);
  }
  function record(depth, o = {}) {
    for (let n = below(6); n--;) o[key()] = value(depth);
    return (made.push(o), o);
  }
  function list(depth, o = []) {
    for (let n = pick([0, 1, 2, 5, depth < 2 ? 40 : 3]); n--;) o.push(value(depth));
    return (made.push(o), o);
  }
  const either = depth => (below(2) ? record(depth) : list(depth));
  const define = (o, name, d) => (Reflect.defineProperty(o, name, { configurable: true, ...d }), o);
  const returning = (what, x) => name => (meddle(what + " " + name), x);
  const odd = [
    () => Symbol("s"),
    () => 5n,
    () => () => {},
    () => new Date(below(1e6)),
    () => new Date(NaN),
    () => /a+/g,
    () => Object(pick([1, "s", false])),
    () => new Uint8Array([1, 2]),
    () => new Float64Array(2),
    () => new ArrayBuffer(3),
    () => Promise.resolve(),
    () => pick(made),
    () => pick(made),
    () => pick(guests),
    () => pick(guests),
    () => pick(guests),
    () => Array.from({ length: 30 }, (_, n) => n / pick([1, 1, 1, 2])),
    () => Object.fromEntries(Array.from({ length: 150 }, (_, n) => ["k" + n, n])),
    () => Array.from({ length: pick([47, 50, 127, 130, 300]) }).reduce(inner => (below(2) ? [inner] : { inner }), 1),
    d => new Map([[value(d), value(d)]]),
    d => new Set([value(d), value(d)]),
    d => [value(d), , value(d)],
    d => Object.assign(list(d), { extra: value(d), 50: 1 }),
    d => Object.assign(either(d), { [Symbol("key")]: value(d) }),
    d => Object.freeze(either(d)),
    d => Object.setPrototypeOf(either(d), null),
    d => Object.setPrototypeOf(either(d), { toJSON: returning("inherited", value(d)) }),
    d => Object.setPrototypeOf([1, , 2], list(d)),
    d =>
      Object.setPrototypeOf(
        either(d),
        new Proxy({}, { get: (_, name) => void (name === "toJSON" && meddle("above")) }),
      ),
    d => record(d, new (class Row {})()),
    d => list(d, new (class Rows extends Array {})()),
    d => define(either(d), "toJSON", { value: returning("toJSON", unusual(d)), enumerable: !below(2) }),
    d => define(either(d), "toJSON", { value: 1, enumerable: true }),
    d => define(either(d), "toJSON", { get: returning("get toJSON") }),
    d => define(either(d), pick(["0", "z"]), { get: returning("get", unusual(d)), enumerable: !!below(3) }),
    d => define(either(d), pick(["0", "z", "__proto__"]), { value: value(d), enumerable: !below(2) }),
    d => (o => (delete o[Object.keys(o)[0]], o))(record(d)),
    d => (o => Object.assign(o, { 0: [o] }))(either(d)),
    d => new Proxy(record(d), { ownKeys: o => (meddle("keys"), Reflect.ownKeys(o)) }),
  ];
  function value(depth) {
    if (!below(rarity)) return pick(odd)(depth + 1);
    return below(6) < depth + (depth > 0) ? leaf() : either(depth + 1);
  }
  return value(0);
}
