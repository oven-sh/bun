// Elements of lists added to what properties, globals, keys, private fields and lists hold: int32s that overflow, fractions, zeros, texts, accessors, frozen holders, changed lists.
// STATISTIC: LoopsUnswitched >= 1
// @ts-nocheck
const hard = JSON.parse('{"k":"k","n":3}');
const lists = {
  ints: JSON.parse("[" + Array.from({ length: 24 }, (_, k) => (k * 37) % 101).join() + "]"),
  small: [1, 2, 3],
  doubles: JSON.parse("[" + Array.from({ length: 24 }, (_, k) => ((k * 37) % 101) / 4).join() + "]"),
  large: JSON.parse("[2147483647,2147483647,-2147483648,1,2147483647,5,2147483646,-1]"),
  zeros: [0, -0, 0, -0, 1, -1],
  nan: [1, NaN, 2, Infinity, -Infinity, 3],
  mixed: JSON.parse('[1,2,"a",4,null,6,7.5,true]'),
  holes: (() => {
    const l = JSON.parse("[1,2,3,4,5,6,7,8]");
    delete l[4];
    return l;
  })(),
  turning: (() => {
    const l = [1, 2, 3, 4, 5, 6];
    return l;
  })(),
  objects: [
    1,
    2,
    {
      valueOf() {
        calls++;
        return 5;
      },
    },
    4,
  ],
  big: [1n, 2n, 3n],
  view: new Int32Array([1, 2, 2147483647, 4]),
  floats: new Float64Array([1, 2.5, -0, 3]),
  frozen: Object.freeze([3, 1, 4]),
  empty: [],
  proxy: new Proxy([1, 2, 3, 4], {
    get(t, k) {
      if (k !== "length") calls++;
      return t[k];
    },
  }),
  texts: ["a", "b"],
};
let calls = 0,
  sink = 0,
  total = 0;
globalThis.RTK_TOTAL = 0;
function show(v) {
  return typeof v === "number"
    ? Object.is(v, -0)
      ? "-0"
      : String(v)
    : typeof v === "bigint"
      ? v + "n"
      : typeof v === "object" && v
        ? "{" +
          Object.keys(v)
            .map(k => k + ":" + show(v[k]))
            .join() +
          "}"
        : typeof v === "function"
          ? "function"
          : typeof v + ":" + String(v);
}
class Counter {
  total = 0;
  #hidden = 0;
  static all = 0;
  add(x) {
    this.total += x;
  }
  hide(x) {
    this.#hidden += x;
  }
  get hidden() {
    return this.#hidden;
  }
  count(x) {
    this.total = (this.total + x) & 1023;
    Counter.all += x;
  }
}
function g0(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      o.seen -= x;
      o[K] -= x;
      globalThis.RTK_TOTAL = (globalThis.RTK_TOTAL + x) & 1023;
      s += x;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 5e9;
  globalThis.RTK_TOTAL = -2147483640;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = new Proxy({ total: -1 }, {}),
    p = Object.create({ total: "s" });
  try {
    said = show(g0(lists.big, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g0", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = 5e9;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = new Proxy({ total: -1 }, {}),
    p = Object.create({ total: "s" });
  try {
    said = show(g0(lists.ints.slice(), o, o, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g0", "ints", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = "s";
  globalThis.RTK_TOTAL = -1;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = new Proxy({ total: -1 }, {}),
    p = Object.create({ total: "s" });
  try {
    said = show(g0(lists.floats, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g0", "floats", said, calls, show(sink));
}
function g1(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < of.length; i++) {
      const x = of[i];
      o.a += x;
      s = (s + x) | 0;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = NaN;
  globalThis.RTK_TOTAL = {};
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.create({ total: true }),
    p = { total: 1n, seen: 0, best: 1 };
  try {
    said = show(g1(lists.texts, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g1", "texts", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 2147483640;
  globalThis.RTK_TOTAL = undefined;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.create({ total: true }),
    p = { total: 1n, seen: 0, best: 1 };
  try {
    said = show(g1(lists.big, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g1", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.create({ total: true }),
    p = { total: 1n, seen: 0, best: 1 };
  try {
    said = show(g1(lists.mixed.slice(), o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g1", "mixed", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 5e9;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.create({ total: true }),
    p = { total: 1n, seen: 0, best: 1 };
  try {
    said = show(g1(lists.zeros, o, o, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g1", "zeros", said, calls, show(sink));
}
function g2(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  try {
    for (let r = 0; r < 6; r++)
      for (let i = 0; i < of.length; i++) {
        const x = of[i];
        o.seen = (o.seen + x) | 0;
        s++;
      }
  } catch (e) {
    s = e.name;
  }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 2147483640;
  globalThis.RTK_TOTAL = -2147483640;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: -0 }),
    p = Object.create({ total: undefined });
  try {
    said = show(g2(lists.frozen, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g2", "frozen", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = {};
  globalThis.RTK_TOTAL = 0.5;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: -0 }),
    p = Object.create({ total: undefined });
  try {
    said = show(g2(lists.zeros, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g2", "zeros", said, calls, show(sink));
}
function g3(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < 4; i++) {
      const x = of[i];
      globalThis.RTK_TOTAL += x;
      o.total = (o.total - of[i]) ^ 5;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = true;
  globalThis.RTK_TOTAL = null;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: NaN }),
    p = { total: 2147483640, seen: 0, best: 1 };
  try {
    said = show(g3(lists.texts, o, o, ["a"], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g3", "texts", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = null;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: NaN }),
    p = { total: 2147483640, seen: 0, best: 1 };
  try {
    said = show(g3(lists.ints.slice(), o, p, ["a"], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g3", "ints", said, calls, show(sink));
}
function g4(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < of.length; i++) {
      const x = of[i];
      sink = x;
      p.total = (p.total + x) & 1023;
      o.total -= x;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = true;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: true, seen: 0, best: 1 },
    p = { total: undefined };
  try {
    said = show(g4(lists.big, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g4", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = "s";
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: true, seen: 0, best: 1 },
    p = { total: undefined };
  try {
    said = show(g4(lists.view, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g4", "view", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 1;
  globalThis.RTK_TOTAL = true;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: true, seen: 0, best: 1 },
    p = { total: undefined };
  try {
    said = show(g4(lists.empty, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g4", "empty", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = -1;
  globalThis.RTK_TOTAL = true;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: true, seen: 0, best: 1 },
    p = { total: undefined };
  try {
    said = show(g4(lists.texts, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g4", "texts", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = {};
  globalThis.RTK_TOTAL = true;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: true, seen: 0, best: 1 },
    p = { total: undefined };
  try {
    said = show(g4(lists.small.slice(), o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g4", "small", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = -2147483640;
  globalThis.RTK_TOTAL = true;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: true, seen: 0, best: 1 },
    p = { total: undefined };
  try {
    said = show(g4(lists.holes, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g4", "holes", said, calls, show(sink));
}
function g5(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 6; r++)
    for (let i = 0; i < of.length; i++) {
      const x = of[i];
      if (x > 3) q[0] += x;
      o[K] += x;
      s = (s + x) | 0;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 1;
  globalThis.RTK_TOTAL = 5e9;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 5e9, seen: 0, best: 1 },
    p = new Proxy({ total: 0 }, {});
  try {
    said = show(g5(lists.empty, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g5", "empty", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 1n;
  globalThis.RTK_TOTAL = -1;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 5e9, seen: 0, best: 1 },
    p = new Proxy({ total: 0 }, {});
  try {
    said = show(g5(lists.ints.slice(), o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g5", "ints", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = null;
  globalThis.RTK_TOTAL = -0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 5e9, seen: 0, best: 1 },
    p = new Proxy({ total: 0 }, {});
  try {
    said = show(g5(lists.doubles.slice(), o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g5", "doubles", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 5e9, seen: 0, best: 1 },
    p = new Proxy({ total: 0 }, {});
  try {
    said = show(g5(lists.large, o, o, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g5", "large", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = -0;
  globalThis.RTK_TOTAL = undefined;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 5e9, seen: 0, best: 1 },
    p = new Proxy({ total: 0 }, {});
  try {
    said = show(g5(lists.nan, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g5", "nan", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 1;
  globalThis.RTK_TOTAL = 5e9;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 5e9, seen: 0, best: 1 },
    p = new Proxy({ total: 0 }, {});
  try {
    said = show(g5(lists.texts, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g5", "texts", said, calls, show(sink));
}
function g6(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      q[0] = of[i] + q[0];
      q[0] += x;
      total += x;
      s = (s + x) | 0;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = undefined;
  globalThis.RTK_TOTAL = -0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = Object.freeze({ total: -2147483640 });
  try {
    said = show(g6(lists.nan, o, o, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g6", "nan", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 5e9;
  globalThis.RTK_TOTAL = true;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = Object.freeze({ total: -2147483640 });
  try {
    said = show(g6(lists.small.slice(), o, o, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g6", "small", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 5e9;
  globalThis.RTK_TOTAL = {};
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = Object.freeze({ total: -2147483640 });
  try {
    said = show(g6(lists.floats, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g6", "floats", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = {};
  globalThis.RTK_TOTAL = -2147483640;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = Object.freeze({ total: -2147483640 });
  try {
    said = show(g6(lists.view, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g6", "view", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = true;
  globalThis.RTK_TOTAL = NaN;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = Object.freeze({ total: -2147483640 });
  try {
    said = show(g6(lists.ints.slice(), o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g6", "ints", said, calls, show(sink));
}
function g7(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      if (x > 3) p.total += x;
      o.a -= x;
      q[0] = of[i] + q[0];
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = "s";
  globalThis.RTK_TOTAL = 5e9;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = [NaN],
    p = { total: NaN, seen: 0, best: 1 };
  try {
    said = show(g7(lists.turning.slice(), o, o, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g7", "turning", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = 2147483640;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = [NaN],
    p = { total: NaN, seen: 0, best: 1 };
  try {
    said = show(g7(lists.ints.slice(), o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g7", "ints", said, calls, show(sink));
}
function g8(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 2; r++)
    for (let i = 0; i < of.length; i++) {
      const x = of[i];
      c.add(x);
      o[K] = (o[K] + x) | 0;
      s = (s + x) | 0;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 0;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: -0, writable: true }),
    p = { total: NaN };
  try {
    said = show(g8(lists.ints.slice(), o, o, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g8", "ints", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = "s";
  globalThis.RTK_TOTAL = null;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: -0, writable: true }),
    p = { total: NaN };
  try {
    said = show(g8(lists.view, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g8", "view", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = 0.5;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: -0, writable: true }),
    p = { total: NaN };
  try {
    said = show(g8(lists.nan, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g8", "nan", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = "s";
  globalThis.RTK_TOTAL = 0.5;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: -0, writable: true }),
    p = { total: NaN };
  try {
    said = show(g8(lists.zeros, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g8", "zeros", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = {};
  globalThis.RTK_TOTAL = "s";
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: -0, writable: true }),
    p = { total: NaN };
  try {
    said = show(g8(lists.floats, o, p, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g8", "floats", said, calls, show(sink));
}
function g9(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 6; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      if (x > 3) o.a += x;
      o.total = o.total + x + 1;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = -0;
  globalThis.RTK_TOTAL = 1;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: NaN, writable: true }),
    p = { a: { total: {} } }.a;
  try {
    said = show(g9(lists.zeros, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g9", "zeros", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = -1;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: NaN, writable: true }),
    p = { a: { total: {} } }.a;
  try {
    said = show(g9(lists.big, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g9", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = -0;
  globalThis.RTK_TOTAL = undefined;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: NaN, writable: true }),
    p = { a: { total: {} } }.a;
  try {
    said = show(g9(lists.floats, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g9", "floats", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = null;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: NaN, writable: true }),
    p = { a: { total: {} } }.a;
  try {
    said = show(g9(lists.empty, o, o, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g9", "empty", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0;
  globalThis.RTK_TOTAL = 0.5;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.defineProperty({}, "total", { value: NaN, writable: true }),
    p = { a: { total: {} } }.a;
  try {
    said = show(g9(lists.frozen, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g9", "frozen", said, calls, show(sink));
}
function g10(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < 4; i++) {
      const x = of[i];
      o.a += x;
      s++;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = null;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = { a: { total: -0 } }.a;
  try {
    said = show(g10(lists.view, o, p, [0.5], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g10", "view", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = NaN;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.freeze({ total: 0 }),
    p = { a: { total: -0 } }.a;
  try {
    said = show(g10(lists.floats, o, p, [0.5], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g10", "floats", said, calls, show(sink));
}
function g11(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      o.seen += x;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 1;
  globalThis.RTK_TOTAL = "s";
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = [undefined],
    p = {
      get total() {
        calls++;
        return 1;
      },
      set total(v) {
        sink = v;
      },
    };
  try {
    said = show(g11(lists.mixed.slice(), o, o, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g11", "mixed", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 1n;
  globalThis.RTK_TOTAL = 2147483640;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = [undefined],
    p = {
      get total() {
        calls++;
        return 1;
      },
      set total(v) {
        sink = v;
      },
    };
  try {
    said = show(g11(lists.doubles.slice(), o, o, new Int32Array(2), c));
  } catch (e) {
    said = e.name;
  }
  console.log("g11", "doubles", said, calls, show(sink));
}
function g12(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 1; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      if (i === 3) o.total = null;
      o[K] += of[i];
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 0;
  globalThis.RTK_TOTAL = undefined;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: {} },
    p = Object.create({ total: 0 });
  try {
    said = show(g12(lists.big, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g12", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: {} },
    p = Object.create({ total: 0 });
  try {
    said = show(g12(lists.small.slice(), o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g12", "small", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = NaN;
  globalThis.RTK_TOTAL = 1n;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: {} },
    p = Object.create({ total: 0 });
  try {
    said = show(g12(lists.nan, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g12", "nan", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 0;
  globalThis.RTK_TOTAL = -0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: {} },
    p = Object.create({ total: 0 });
  try {
    said = show(g12(lists.turning.slice(), o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g12", "turning", said, calls, show(sink));
}
function g13(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 6; r++)
    for (let i = 0; i < of.length; i++) {
      const x = of[i];
      if (x > 3) o[K] += x;
      o.a = (o.a + x) | 0;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = undefined;
  globalThis.RTK_TOTAL = 0.5;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 0.5, seen: 0, best: 1 },
    p = { total: null, seen: 0, best: 1 };
  try {
    said = show(g13(lists.ints.slice(), o, o, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g13", "ints", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = undefined;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { total: 0.5, seen: 0, best: 1 },
    p = { total: null, seen: 0, best: 1 };
  try {
    said = show(g13(lists.ints.slice(), o, o, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g13", "ints", said, calls, show(sink));
}
function g14(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  try {
    for (let r = 0; r < 2; r++)
      for (let i = 0; i < of.length; i++) {
        const x = of[i];
        o.seen = (o.seen + x) | 0;
      }
  } catch (e) {
    s = e.name;
  }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = -1;
  globalThis.RTK_TOTAL = -2147483640;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.assign(JSON.parse("{}"), { total: -2147483640 }),
    p = { a: { total: 0 } }.a;
  try {
    said = show(g14(lists.empty, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g14", "empty", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = {};
  globalThis.RTK_TOTAL = 5e9;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.assign(JSON.parse("{}"), { total: -2147483640 }),
    p = { a: { total: 0 } }.a;
  try {
    said = show(g14(lists.big, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g14", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = 1;
  globalThis.RTK_TOTAL = 1;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.assign(JSON.parse("{}"), { total: -2147483640 }),
    p = { a: { total: 0 } }.a;
  try {
    said = show(g14(lists.small.slice(), o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g14", "small", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = NaN;
  globalThis.RTK_TOTAL = 0;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.assign(JSON.parse("{}"), { total: -2147483640 }),
    p = { a: { total: 0 } }.a;
  try {
    said = show(g14(lists.texts, o, o, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g14", "texts", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = -2147483640;
  globalThis.RTK_TOTAL = {};
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = Object.assign(JSON.parse("{}"), { total: -2147483640 }),
    p = { a: { total: 0 } }.a;
  try {
    said = show(g14(lists.large, o, p, [0, 1], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g14", "large", said, calls, show(sink));
}
function g15(of, o, p, q, c) {
  let s = 0;
  const K = hard.k === "k" ? "total" : "seen";
  for (let r = 0; r < 6; r++)
    for (let i = 0; i < 8; i++) {
      const x = of[i];
      o.total = (o.total + x) & 1023;
      o.total = (o.total + x) & 1023;
      o.total += x;
      s++;
    }
  return [s, o, p, q, c.total, c.hidden, Counter.all, globalThis.RTK_TOTAL, total];
}
{
  calls = sink = 0;
  total = 0.5;
  globalThis.RTK_TOTAL = -1;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { a: { total: 1 } }.a,
    p = { a: { total: 5e9 } }.a;
  try {
    said = show(g15(lists.big, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g15", "big", said, calls, show(sink));
}
{
  calls = sink = 0;
  total = null;
  globalThis.RTK_TOTAL = -1;
  Counter.all = 0;
  let said;
  const c = new Counter();
  const o = { a: { total: 1 } }.a,
    p = { a: { total: 5e9 } }.a;
  try {
    said = show(g15(lists.proxy, o, p, [], c));
  } catch (e) {
    said = e.name;
  }
  console.log("g15", "proxy", said, calls, show(sink));
}
