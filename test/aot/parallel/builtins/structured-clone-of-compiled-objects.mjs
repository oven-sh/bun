// structuredClone copies the objects of compiled code by their keys, and a Map or Set of primitives whole.
const show = v => Bun.inspect(v, { depth: 8, sorted: false });
const out = [];
const check = (name, value) => {
  let r;
  try {
    const c = structuredClone(value);
    r =
      show(c) +
      " keys " +
      JSON.stringify(Object.keys(c ?? {})) +
      " proto " +
      (c !== null && typeof c === "object" ? Object.getPrototypeOf(c) === Object.prototype : "");
  } catch (e) {
    r = e.name + ": " + e.message;
  }
  console.log(name, r);
};
class P {
  x = 1;
  #h = 2;
  constructor(y) {
    this.y = y;
  }
  get g() {
    return 3;
  }
  m() {}
}
class Q extends P {
  z = "q";
}
function F(a) {
  this.a = a;
}
F.prototype.b = 2;
const make = (a, b) => ({ a, b, c: { d: a } });
check("literals", [make(1, "x"), make(2.5, "y"), make(-0, null), make(NaN, undefined), make(1n, true)]);
check("same keys, other order", [
  { p: 1, q: 2 },
  { q: 1, p: 2 },
  { p: 3, q: 4 },
]);
check("class", [new P(1), new P("s"), new Q(2), new F(3)]);
const late = i => {
  const o = { id: i, n: i * 1.5 };
  if (i % 2) o.extra = i;
  if (i % 3 === 0) delete o.n;
  if (i % 5 === 0) {
    o.n = "back";
  }
  return o;
};
check(
  "added and deleted",
  Array.from({ length: 16 }, (_, i) => late(i)),
);
check("frozen", [Object.freeze({ a: 1 }), Object.seal({ a: 2 }), Object.preventExtensions({ a: 3 }), { a: 4 }]);
const fr = structuredClone([Object.freeze({ a: 1 }), { a: 2 }]);
fr[0].a = 9;
fr[1].b = 1;
fr[0].c = 2;
console.log(show(fr), Object.isFrozen(fr[0]));
check("getter", [
  { a: 1 },
  {
    get a() {
      return 7;
    },
  },
  { a: 3 },
]);
check("getter after the same keys", [
  { a: 1, b: 2 },
  Object.defineProperty({ a: 1, b: 2 }, "a", {
    get() {
      return 8;
    },
    enumerable: true,
    configurable: true,
  }),
]);
check("hidden", [{ a: 1, b: 2 }, Object.defineProperty({ a: 1, b: 2 }, "a", { enumerable: false })]);
check("readonly", [{ a: 1, b: 2 }, Object.defineProperty({ a: 1, b: 2 }, "a", { writable: false })]);
check("symbols", [
  { a: 1, [Symbol("s")]: 2 },
  { a: 3, [Symbol.iterator]: 1 },
]);
check("indexes", [{ 1: "a", 0: "b", x: 1 }, { 1: "c", 0: "d", x: 2 }, { 5: 1 }]);
check("odd names", [
  { "": 1, "__proto__x": 2, "é": 3, "日本": 4 },
  { ["__proto__"]: 5, a: 1 },
  { constructor: 1, toString: 2 },
]);
check("prototypes", [
  Object.create({ a: 1 }),
  Object.create(null),
  Object.assign(Object.create(null), { a: 1 }),
  { __proto__: { z: 1 }, a: 1 },
]);
check("function", { a: 1, f() {} });
check("function 2", [
  { a: 1, f: 1 },
  { a: 1, f: () => 1 },
]);
check("symbol value", [{ a: 1 }, { a: Symbol("x") }]);
const big = {};
for (let i = 0; i < 100; i++) big["k" + i] = i;
check("many", [big, { ...big }]);
const mid = () => ({
  a0: 1,
  a1: 2,
  a2: 3,
  a3: 4,
  a4: 5,
  a5: 6,
  a6: 7,
  a7: 8,
  a8: 9,
  a9: 10,
  b0: 11,
  b1: "x",
  b2: null,
  b3: undefined,
  b4: true,
  b5: 1.5,
});
check("middle", [mid(), mid()]);
const loop = { name: "l" };
loop.self = loop;
loop.list = [loop, { loop }];
const lc = structuredClone(loop);
console.log(lc.self === lc, lc.list[0] === lc, lc.list[1].loop === lc, lc !== loop);
const shared = { s: 1 };
const sc = structuredClone({ a: shared, b: shared, c: [shared] });
console.log(sc.a === sc.b, sc.b === sc.c[0], sc.a !== shared);
const mut = [
  { v: [1], w: { x: 1 } },
  { v: [2], w: { x: 2 } },
];
const mc = structuredClone(mut);
mc[1].w.x = 99;
mc[1].v.push(3);
mc[0].w = null;
console.log(show(mut), show(mc));
const s = new Set([
  "a",
  1,
  -0,
  NaN,
  null,
  undefined,
  true,
  2n,
  "b".repeat(5),
  "abcdefghijklmnopqrstuvwxyz".slice(3, 20),
]);
s.delete("a");
s.add("a");
s.delete(1);
check("set", s);
check("sets", [new Set(), new Set([1]), new Set(["x", 1.5]), new Set([{ a: 1 }, 2]), new Set([[1], "y"])]);
const m = new Map([
  ["a", 1],
  [1, "a"],
  [NaN, NaN],
  [-0, -0],
  [null, undefined],
  ["k", "longer string of text"],
]);
m.delete(1);
m.set("z", 1);
m.set("a", 2);
check("map", m);
check("maps", [new Map(), new Map([[1, { a: 1 }]]), new Map([[{ k: 1 }, 2]]), new Map([["m", new Map([["n", 1]])]])]);
const cs = structuredClone(s);
cs.add("new");
cs.delete("a");
console.log(s.size, cs.size, s.has("a"), cs.has("a"), [...cs].length, cs.has(NaN), cs.has(0));
const cm = structuredClone(m);
cm.set("a", 77);
cm.delete("z");
console.log(m.get("a"), cm.get("a"), m.size, cm.size, [...cm.keys()].map(String).join());
const large = new Map(Array.from({ length: 3000 }, (_, i) => ["key" + i, i]));
for (let i = 0; i < 2900; i++) large.delete("key" + i);
const lg = structuredClone(large);
console.log(lg.size, lg.get("key2950"), [...lg][0].join());
for (let i = 0; i < 500; i++) lg.set("more" + i, i);
console.log(lg.size, large.size);
class X extends Set {}
class Y extends Map {
  z = 1;
}
check("subclasses", [new X([1]), new Y([[1, 2]])]);
const named = new Set([1]);
named.prop = 5;
check("set with a property", named);
const sp = new Map([["p", new Proxy({}, {})]]);
check("map of a proxy", sp);
const it = new Map([
  [1, 1],
  [2, 2],
  [3, 3],
]);
const iter = it.keys();
iter.next();
const ic = structuredClone(it);
it.delete(2);
console.log([...iter].join(), [...ic.keys()].join());
check("dates and more", {
  d: new Date(5),
  r: /x/gi,
  u: new Uint8Array([1, 2]),
  e: new RangeError("m").message,
  b: new Boolean(false),
  n: Object(5n),
});
for (let i = 0; i < 3000; i++) {
  const c = structuredClone([
    { id: i, tags: new Set(["t" + (i % 7), i]), m: new Map([["k" + i, i / 2]]), o: { p: i, q: "s" + i } },
  ]);
  if (
    c[0].id !== i ||
    !c[0].tags.has(i) ||
    c[0].m.get("k" + i) !== i / 2 ||
    c[0].o.q !== "s" + i ||
    Object.keys(c[0]).join() !== "id,tags,m,o"
  ) {
    console.log("WRONG", i, show(c));
    break;
  }
  if (i % 500 === 0) Bun.gc(true);
}
const many = Array.from({ length: 20000 }, (_, i) => ({ a: i, b: "x" + i, c: [i], d: { e: i } }));
const mn = structuredClone(many);
let bad = 0;
for (let i = 0; i < many.length; i++)
  if (mn[i].a !== i || mn[i].b !== "x" + i || mn[i].c[0] !== i || mn[i].d.e !== i || mn[i].d === many[i].d) bad++;
console.log("bad", bad);
const { port1, port2 } = new MessageChannel();
port2.onmessage = e => {
  console.log(show(e.data));
  port1.close();
};
port1.postMessage([make(1, 2), new Set([1, "a"]), new Map([["x", { y: 1 }]])]);
