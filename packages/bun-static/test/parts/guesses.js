// With an argument, it only runs what the profile is to see. Without, it then breaks each guess.

const show = f => {
  try {
    const result = f();
    return Object.is(result, -0) ? "-0" : String(result);
  } catch (error) {
    return error.name;
  }
};
class Box {
  held = 1;
  get value() {
    return this.held;
  }
  get inner() {
    return this.next ? this.next.inner : 0;
  }
}
const lazy = n => ({
  get value() {
    return n;
  },
});
const [ofBox, ofLazy, ofEither, sizeOf] = [o => o.value, o => o.value, o => o.value, o => o.size];
const kinds = [Array, Uint8Array, Uint16Array, Int32Array, Uint32Array];
const stores = [
  (a, i, x) => (a[i] = x),
  (a, i, x) => (a[i] = x),
  (a, i, x) => (a[i] = x),
  (a, i, x) => (a[i] = x),
  (a, i, x) => (a[i] = x),
];
const box = Object.assign(new Box(), { next: Object.assign(new Box(), { next: null }) });
for (let n = 0; n < 2000; n++) {
  (ofBox(box), ofLazy(lazy(n)), ofEither(n < 1000 ? box : lazy(n)), sizeOf(new Map()), box.inner);
  kinds.forEach((C, k) => stores[k](new C(2), n & 1, n));
}
if (process.argv.length > 2) process.exit(0);

const receivers = () => [
  ...[box, lazy("l"), { value: [2] }, { set value(x) {} }, Object.create(box), new Set([1]), [1], "s", 1, null],
  ...[Symbol(), 1n, new Proxy(box, {}), Object.create(Map.prototype)],
];
const readAll = () => {
  for (const read of [ofBox, ofLazy, ofEither, sizeOf])
    console.log(...receivers().map(o => Array.from({ length: 300 }, () => show(() => read(o))).at(-1)), ofBox(box));
};
for (const d of [{}, { get: () => "other" }, { get: undefined }, { value: "plain" }, { get: Math.max }])
  (Object.defineProperty(Box.prototype, "value", d), readAll());
(delete Box.prototype.value, readAll());
box.next.next = box;
console.log(show(() => box.inner));

const values = [0, -0, 1, -1, 0.5, -0.5, 2.5, -2.5, 0.49999999999999994, 257, 2 ** 31, 2 ** 32 + 3, 2 ** 52 + 1, 1e300];
values.push(NaN, Infinity, -Infinity, "7", null, undefined, true, [3], 1n);
for (const store of stores)
  for (const make of [...kinds.map(C => () => new C(2)), () => Object.freeze([1, 2]), () => new Uint8ClampedArray(2)])
    for (const i of [1, 2, -1, 0.5, "0"])
      console.log(values.slice(0, -1).map(x => show((a = make()) => (store(a, i, x), a))) + "");
for (const f of [Math.round, Math.ceil, Math.abs, Number.isInteger, Number.isNaN])
  console.log(values.map(x => show(() => f(x))).join());
console.log(values.map(x => [...values, 0 / 0, "78".slice(0, 1)].map(y => +Object.is(x, y)).join("")).join());

function all(a, b, c, d, e, ...rest) {
  return JSON.stringify([this, a, b, c, d, e, rest]);
}
const list = [1, 2, 3, 4, 5, 6, 7];
for (let n = 0; n < 7; n++) console.log(all.bind(...list.slice(0, n))(8), all.bind(...list.slice(0, n))());
console.log(all.apply(0, list), Reflect.apply(all, 0, [1, , 3, 4, 5, , 7]), Math.max.apply(0, list));
console.log(((a = (list.length = 0), b, c, d, e, f) => e + f).apply(0, ((list[0] = undefined), list)));
console.log([1, , 3, 4].reduce((sum, x, n, a) => (a.pop(), sum + x + n), ""));

for (const text of ["", "a", "é", "日本😀", "\ud800a", "é".repeat(9000)])
  for (const encoding of [undefined, "utf8", "latin1"])
    console.log(Buffer.from(text, encoding).subarray(-9).toString("hex"), Buffer.byteLength(text, encoding));
for (const o of [/a/g, {}, Object.freeze({ lastIndex: 1 }), null])
  console.log(show(() => ((o.lastIndex = [2]), o.lastIndex)));
console.log([1, 2, 3].map(() => /a/g.test("a") + /a/y.test("a") + /(b)/.exec("ab").index).join());

const buffers = Array.from({ length: 3000 }, () => new Uint8Array(8)).map(a => [a, a.subarray(2)]);
console.log(buffers.filter(([a, b], n) => (n % 3 || a.buffer.transfer(0), a.length + b.length)).length);

// JSON of every size, with escapes at every position.
let seed = 1;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const pieces = [
  "plain text ",
  "a",
  '"',
  "\\",
  "\n",
  "\t\r\b\f",
  "é\x8a",
  "\v",
  "\0\x1f",
  "\u010a\u0122",
  "😀",
  "\ud800",
  "\udc00",
];
for (let n = 0; n < 200; n++) {
  const [count, rarity] = [1 + random(pieces.length), 1 + random(30)];
  const text = size => Array.from({ length: random(size) }, () => pieces[random(random(rarity) ? 6 : count)]).join("");
  const value = [Array(random(n % 5 ? 3 : 300)).fill(text(900)), n, { [text(9)]: text(3000) }, n % 7 || new Date(0)];
  console.log(
    Bun.hash.crc32(JSON.stringify(value, null, n % 3) + JSON.stringify("a".repeat(n & 1) + "😀".repeat(900))),
  );
}

// Garbage of every kind, with and without cycles, that shares what stays.
const kept = [];
for (let n = 0; n < 6000; n++) {
  const text = ("x" + n).repeat(n % 500 ? 20 : 3000);
  const o = {
    text: text.slice(3),
    old: kept[n % 50],
    list: Array(n % 700 ? n % 60 : 3000).fill({ n }),
    big: BigInt(n),
  };
  o.child = Object.create({ read: () => text, pattern: /a/, table: new Map([[o.list, text]]) });
  if (n % 3) o.list.push(o);
  if (n % 97 === 0) kept.push(o);
}
console.log(kept.reduce((sum, o) => sum + o.text.length + o.child.read().length + (o.list[0]?.n ?? 0), 0));
export {};
