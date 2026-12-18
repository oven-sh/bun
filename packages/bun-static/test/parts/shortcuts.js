// Without an argument, each function gets hot with ordinary values. With one, it then meets the others.
const show = x => (Object.is(x, -0) ? "-0" : typeof x + " " + (typeof x === "object" ? JSON.stringify(x) : String(x)));
const attempt = (f, ...args) => {
  try {
    return show(f(...args));
  } catch (error) {
    return error.name;
  }
};
const copy = text => [...text].join("");

const binary = [
  (a, b) => Math.max(a, b),
  (a, b) => Math.min(a, b),
  a => Math.max(0, a),
  a => Math.min(a | 0, -0),
  (a, b) => Object.is(a, b),
  (a, b) => a + b,
  a => Math.clz32(a),
  (a, b) => Math.clz32(-(a | 0) ^ b) * 3,
  (a, b) => Math.imul(a, b),
  a => Math.imul(a >>> 0, -3),
  a => -(a | 0),
  a => -(a >>> 0) >>> 0,
  a => (a | 0) * -4,
  a => (a | 0) * 0,
  (a, b) => (a | 0) * 4 + (b >>> 0) * 1000,
  a => ((a >>> 0) * 0x7fffffff) | 0,
  a => ((a >>> 0) * 1000003 * 1000003) | 0,
  a => Object(a) === a,
  a => isNaN(a),
  (a, b) => new Set(["key", null, a]).has(b),
  (a, b) => new Map().set(a, 1).set("key", 2).set(b, 3).size,
];
function walk(o, visit) {
  let text = "";
  for (const key of Object.keys(o)) text += key + visit(o, key);
  return text + Object.keys(o).length;
}
function* lazily(o) {
  for (const key of Object.keys(o)) yield key;
}
function spoil(o) {
  const [first, ...rest] = Object.keys(o);
  return [first, rest.pop(), [...Object.keys(o)].reverse(), Object.keys(o).reverse()];
}
const matches = (pattern, text) => [pattern.test(text), pattern.lastIndex];
const patterns = [/b+/, /b+/g, /b/y, new RegExp(copy("(a|é)b"), "u")];

for (let n = 0; n < 2000; n++) {
  for (const f of binary) f(n, 7);
  for (const pattern of patterns) matches(pattern, "abba");
  (walk({ a: n, b: n }, () => ","), [...lazily({ a: n })], spoil({ a: n, b: n }));
}

if (process.argv[2]) {
  const values = [
    0,
    -0,
    1,
    -1.5,
    NaN,
    Infinity,
    undefined,
    null,
    true,
    "",
    "2",
    "key",
    copy("key"),
    "κ",
    2n,
    BigInt(copy("2")),
    Symbol.iterator,
    [3],
    { valueOf: () => 4 },
  ];
  for (const f of binary) for (const a of values) console.log(values.map(b => attempt(f, a, b)).join());

  const hidden = Object.defineProperty({ a: 1, b: 2 }, "a", { enumerable: false });
  const proxy = new Proxy({ a: 1, b: 2 }, { ownKeys: () => ["b"] });
  for (const o of [
    { a: 1, b: 2 },
    { b: 1, 1: 2, 0: 3 },
    hidden,
    proxy,
    new String("xy"),
    new String("xyz"),
    new Map(),
    ...values,
  ])
    console.log(
      attempt(spoil, o),
      attempt(walk, o, () => ","),
      attempt(spoil, o),
    );
  const changing = { a: 1, b: 2 };
  for (let n = 0; n < 3; n++) console.log(walk(changing, (o, key) => ((o[key + n] = 1), delete o.b)));
  const waiting = lazily({ x: 1, y: 2, z: 3 });
  waiting.next();
  const words = Object.getOwnPropertyNames(Math).sort();
  const crowd = () => words.flatMap(a => words.map(b => walk({ [a]: 1, [b]: 2 }, () => ""))).length > 0;
  console.log(walk({ p: 1, q: 2 }, crowd), [...waiting].join());

  for (const pattern of patterns) for (const text of ["b", "bb", "κéb", ""]) console.log(matches(pattern, text).join());
  console.log(matches(patterns[0].compile("c"), "b").join(), matches(patterns[0], "c").join());

  const long = "a".repeat(140000);
  for (const odd of ["κ", "😀", "\ud83d", "\ude00", "語".repeat(2100), "語".repeat(9000)])
    for (const at of [0, 2047, 2048, long.length]) {
      const bytes = Buffer.from(long.slice(0, at) + odd + long.slice(at));
      console.log(
        bytes.length,
        bytes.reduce((hash, byte) => (hash * 31 + byte) | 0, 0),
      );
    }

  // Cycles of many ages leave holes in every page.
  const kept = Array(30000).fill(null);
  let damaged = 0;
  for (let n = 0, seed = 1; n < 400000; n++) {
    const at = (seed = (seed * 48271) % 2147483647) % (n % 4 ? 500 : kept.length);
    const old = kept[at];
    if (old && (old.at !== at || old.list[0] !== old.n || old.read() !== old.n)) damaged++;
    const node = (kept[at] = { at, n, list: [n], read: () => n });
    if (n % 3) node.list.push(node);
  }
  console.log(damaged);

  const timers = ["a", "b", "c", "d"].map(name => setTimeout(() => console.log(name), 20));
  (timers[0].refresh(), timers[2].refresh(), clearTimeout(timers[3].refresh()), timers[3].refresh());
}
