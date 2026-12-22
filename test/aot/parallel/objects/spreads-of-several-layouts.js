// Spreads and Object.assign in loops, of sources that list their own keys in several orders: keys, for-in, JSON, entries, symbols, descriptors, prototypes.
const log = [];
const sym = Symbol("s");
function one(v, d) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "function") return "fn";
  if (typeof v === "symbol") return "sym";
  if (typeof v === "bigint") return v + "n";
  if (typeof v === "string") return JSON.stringify(v);
  if (v === null || v === undefined || typeof v === "boolean") return String(v);
  if (d > 1) return "..";
  return show(v, d + 1);
}
function show(o, d = 0) {
  if (o === null || typeof o !== "object") return one(o, d);
  let s = Array.isArray(o) ? "[" : "{";
  s += Object.keys(o)
    .map(k => k + ":" + one(o[k], d))
    .join(",");
  if (d > 0) return s + "}";
  let f = "";
  for (const k in o) f += k + " ";
  s += "|" + f;
  let j;
  try {
    j = JSON.stringify(o);
  } catch (e) {
    j = "cyclic";
  }
  s += "|" + j;
  s += "|" + Object.entries(o).length + "|" + Object.getOwnPropertySymbols(o).length;
  const ds = Object.getOwnPropertyDescriptors(o);
  let flags = "";
  for (const k of Reflect.ownKeys(ds)) {
    const p = ds[k];
    flags +=
      (p.writable ? "w" : "") + (p.enumerable ? "e" : "") + (p.configurable ? "c" : "") + (p.get ? "g" : "") + " ";
  }
  s += "|" + flags;
  const p = Object.getPrototypeOf(o);
  s += "|" + (p === Object.prototype ? "O" : p === null ? "N" : p === Array.prototype ? "A" : "?") + Object.isFrozen(o);
  return s;
}
let reads = 0;
function attempt(name, f) {
  for (let turn = 0; turn < 2; turn++) {
    reads = 0;
    let s;
    try {
      s = f();
    } catch (e) {
      s = "threw " + (e && e.constructor && e.constructor.name) + " " + String(e && e.message).slice(0, 40);
    }
    log.push(name + " " + s + " " + reads);
  }
}
class Point {
  x = 1;
  y = 2;
  constructor(z = 3) {
    this.z = z;
  }
  get sum() {
    return 9;
  }
  method() {
    return 1;
  }
}
class Below extends Point {
  w = 4;
}

const as0 = [{ d: "t" }, { y: [1], e: 0.5 }, { a: 1e10, x: 0.5, c: -0, y: 0.5 }, { b: -0, a: true }],
  bs0 = [{ b: "t", a: 2 }, { c: 76, a: 7 }, { a: 2 }],
  base0 = { b: 1e10, c: undefined, e: [1], a: -0 };
function f0(n) {
  const as = as0,
    bs = bs0,
    base = base0;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show({ ...as[i % as.length], ...bs[i % bs.length] }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c0", () => f0(6));
const as1 = [
    { c: 1, x: 1, d: { q: 1 } },
    { x: true, a: [1] },
    { a: 1e10, width: { q: 1 }, d: 0.5 },
    { b: 1e10, a: undefined, d: 1, c: "long text" },
    { a: 7 },
  ],
  bs1 = [{ b: 13, x: 1e10, d: "t" }, { b: 0.5 }],
  base1 = { x: true, c: 1e10, e: 1, y: 9 };
function f1(n) {
  const as = as1,
    bs = bs1,
    base = base1;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, base, bs[i % bs.length], as[i % as.length]);
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c1", () => f1(6));
const as2 = [
    { a: 7, b: 1, c: { q: 1 } },
    { a: 7, b: 1, c: { q: 1 } },
  ],
  bs2 = [{}, undefined, { d: undefined, x: true, width: 1e10 }],
  base2 = { e: 0.5, a: null, c: 1, x: 1e10 };
function f2(n) {
  const as = as2,
    bs = bs2,
    base = base2;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { ...as[i % as.length] };
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c2", () => f2(6));
attempt("c3", () => {
  const as = [{ a: 2, x: 7, width: true, e: { q: 1 } }, null],
    bs = [
      { a: 2, b: 82, c: [1] },
      { a: 2, b: 82, c: [1] },
      { a: 2, b: 82, c: [1] },
      { a: 2, b: 82, c: [1] },
    ],
    base = { c: "long text", a: 1e10, width: true };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    last = Object.assign({}, bs[i % bs.length]);
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
class C4 {
  constructor(p, i) {
    this.style = { ...base4, ...p };
    this.i = i;
  }
}
const base4 = { e: -0 };
function f4(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C4(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c4", () => f4([{}, {}], 6));
attempt("c5", () => {
  const as = [
      { d: 75, width: { q: 1 }, a: true },
      { a: true },
      { x: [1], e: 7, y: 1e10 },
      { width: undefined, d: undefined, x: 1e10 },
    ],
    bs = [{ a: [1] }, { a: 65, b: 1e10 }, { c: 1, a: 2 }, { a: null, b: true }],
    base = { e: { q: 1 }, c: "long text", x: 0.5, a: undefined };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    s += show({ b: i, ...as[i % as.length], ...bs[i % bs.length] }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c6", () => {
  const as = [
      { a: [1], b: -0, c: undefined },
      { a: [1], b: -0, c: undefined },
      { a: [1], b: -0, c: undefined },
      { a: [1], b: -0, c: undefined },
      { a: [1], b: -0, c: undefined },
    ],
    bs = [
      { b: 1, e: 1, d: 7 },
      { y: -0, c: 1e10, d: -0 },
    ],
    base = { a: -0, width: 2 };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p, width: i, ...bs[i % bs.length], y: 2 }));
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c7", () => {
  const as = [
      { b: -0 },
      { x: [1], width: 2, d: 0.5 },
      { d: null, c: true, e: 46 },
      { d: 1, x: 1 },
      {
        get a() {
          reads++;
          return 11;
        },
        b: 2,
      },
    ],
    bs = [{ e: null }, {}, { y: [1], e: 0.5 }, { x: 1, b: 1, y: 1 }, { e: -0, y: 1e10, d: undefined }],
    base = { e: "long text" };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    const m = Object.assign({}, as[i % as.length]);
    m.y = i;
    delete m.c;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const base8 = { c: { q: 1 }, b: 0.5 };
function make8(p, q, i) {
  const base = base8;
  return Object.assign({}, p, q);
}
function f8(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = make8(as[i % as.length], bs[i % bs.length], i);
    s += (m.b === undefined ? "u" : "d") + ("width" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c8", () =>
  f8(
    [
      { a: 1e10, b: true, c: 0.5 },
      { a: 1e10, b: true, c: 0.5 },
      { a: 1e10, b: true, c: 0.5 },
      { a: 1e10, b: true, c: 0.5 },
    ],
    [
      { x: true },
      { c: 1, width: { q: 1 } },
      { c: 1, width: 1, x: 7 },
      { d: 0.5, x: true, y: 1e10 },
      { d: [1], width: "t" },
    ],
    6,
  ),
);
const base9 = { x: { q: 1 }, c: true };
function make9(p, q, i) {
  const base = base9;
  return { ...p };
}
function f9(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push(make9(as[i % as.length], bs[i % bs.length], i));
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c9", () =>
  f9([null, { x: undefined }, {}], [{ c: 7, b: 2, y: 2, d: 1 }, undefined, { a: undefined, d: true, x: 1e10 }, {}], 6),
);
class C10 {
  constructor(p, i) {
    this.style = { ...base10, ...p };
    this.i = i;
  }
}
const base10 = { a: true, y: null, x: true, d: 70 };
function f10(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C10(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c10", () =>
  f10(
    [
      { a: { q: 1 }, b: 64, c: 15 },
      { a: { q: 1 }, b: 64, c: 15 },
      { a: { q: 1 }, b: 64, c: 15 },
    ],
    4,
  ),
);
class C11 {
  constructor(p, i) {
    this.style = { ...base11, ...p };
    this.i = i;
  }
}
const base11 = { e: 2, a: [1], x: 15 };
function f11(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C11(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c11", () => f11([{ width: null }, {}, { x: 0.5 }, { x: "long text", b: -0, a: 1e10 }], 4));
attempt("c12", () => {
  const as = [{}, { a: "t", e: 2, x: 45 }, { b: 40, c: true, x: 2, d: 7 }, { y: 0.5, width: true, a: 1 }],
    bs = [
      { b: "t", e: "t", d: { q: 1 } },
      { x: 1, c: -0, a: 0.5, e: 0.5 },
      { d: 0.5, e: "t", a: null },
      { a: 1, d: null },
      { b: { q: 1 } },
    ],
    base = { width: 1, y: [1] };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p, ...bs[i % bs.length] }));
  for (const m of all) s += show(m);
  return s + show(last);
});
const as13 = [{}, {}, { c: true, d: { q: 1 }, width: 2 }, undefined],
  bs13 = [{ y: 2 }, undefined],
  base13 = { e: [1], width: null, x: true, b: 0.5 };
function f13(n) {
  const as = as13,
    bs = bs13,
    base = base13;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length]);
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c13", () => f13(6));
attempt("c14", () => {
  const as = [
      { a: -0, y: "t", width: "t", c: [1] },
      { b: 0.5, d: 1e10, y: 1, a: "t" },
      { x: 0.5, d: null, c: "long text" },
      null,
    ],
    bs = [{ width: 81, b: undefined }, {}, { x: "long text" }, null],
    base = { b: { q: 1 }, d: true, a: null, y: null };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    const m = { a: i, ...as[i % as.length], ...bs[i % bs.length] };
    s += (m.c === undefined ? "u" : "d") + ("b" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const base15 = { x: { q: 1 }, a: "t", c: undefined, d: 0.5 };
function make15(p, q, i) {
  const base = base15;
  return { ...p, ...q };
}
function f15(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push(make15(as[i % as.length], bs[i % bs.length], i));
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c15", () =>
  f15(
    [{ c: null, a: null }, {}, { c: { q: 1 }, a: 9 }],
    [{}, { e: -0, y: 2 }, { b: 1, y: 2 }, {}, { x: -0, e: 58, width: undefined }],
    8,
  ),
);
attempt("c16", () => {
  const as = [null, {}, { b: { q: 1 } }, { width: undefined, x: true }],
    bs = [{}, { width: { q: 1 }, x: { q: 1 }, b: 7 }, {}],
    base = {};
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p, ...bs[i % bs.length], ...base }));
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c17", () => {
  const as = [{}, undefined],
    bs = [{ a: 7 }, { a: { q: 1 } }, { c: [1], a: 7 }, { a: 96 }, { a: 1 }],
    base = {};
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    const m = Object.assign({}, as[i % as.length]);
    s += one(m.y, 0) + one(m.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c18", () => {
  const as = [{ x: 77, d: 7 }, {}, {}],
    bs = [{}, { width: 2, y: [1] }, null],
    base = { x: [1], d: 7, c: true };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p, ...bs[i % bs.length] }));
  for (const m of all) s += show(m);
  return s + show(last);
});
const base19 = { c: null, a: true };
function make19(p, q, i) {
  const base = base19;
  return Object.assign({ b: i, q: 0 }, p, q);
}
function f19(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    last = make19(as[i % as.length], bs[i % bs.length], i);
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c19", () =>
  f19(
    [
      { a: [1], b: 2 },
      { a: [1], b: true },
      { a: undefined, b: 1e10 },
      { c: 2, a: [1] },
    ],
    [{ a: "long text", b: 1 }, { c: true, a: 1 }, { c: undefined, a: "long text" }, { a: true }, { a: true }],
    8,
  ),
);
const as20 = [
    { x: [1], width: null },
    Object.freeze({ a: 1, b: 2 }),
    { a: { q: 1 }, d: 0.5 },
    { y: 7, width: 11, b: -0, d: null },
  ],
  bs20 = [{}, { a: [1], e: 53, c: 1, x: 7 }, { a: 1, [sym]: 2 }, {}, { d: undefined }],
  base20 = { x: undefined, e: { q: 1 } };
function f20(n) {
  const as = as20,
    bs = bs20,
    base = base20;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, base, as[i % as.length], { width: i });
    m.e = i;
    delete m.x;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c20", () => f20(6));
const as21 = [{ e: -0, c: 0.5 }, {}],
  bs21 = [{ y: "t", c: 2 }, { x: 1 }, { x: 1, c: "t", e: { q: 1 }, b: 2 }],
  base21 = { x: undefined, y: 0.5 };
function f21(n) {
  const as = as21,
    bs = bs21,
    base = base21;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length]);
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c21", () => f21(8));
attempt("c22", () => {
  const as = [{ x: 1e10, width: { q: 1 }, y: true }, {}],
    bs = [
      { a: 2, e: 0.5 },
      new Proxy(
        { a: 1, c: 2 },
        {
          ownKeys(t) {
            reads++;
            return ["c", "a"];
          },
          get(t, k) {
            reads += 10;
            return t[k];
          },
        },
      ),
    ],
    base = { y: 1e10, a: "t" };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({ e: i, c: 0 }, p, bs[i % bs.length]));
  for (const m of all) s += show(m);
  return s + show(last);
});
const as23 = [{ a: true, b: "t" }, {}, { b: null, a: { q: 1 } }],
  bs23 = [
    { a: 1e10, b: "t", c: 1 },
    { a: 1e10, b: "t", c: 1 },
  ],
  base23 = { e: 1, b: 2, width: true, x: -0 };
function f23(n) {
  const as = as23,
    bs = bs23,
    base = base23;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show(Object.assign({}, as[i % as.length])) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c23", () => f23(8));
attempt("c24", () => {
  const as = [{ y: true }, { c: 95, e: { q: 1 } }, true],
    bs = [{ x: [1], y: 2 }, { c: null, a: 1e10 }, {}, { b: true, width: 1 }],
    base = {};
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    const m = Object.assign({ y: i, x: 0 }, as[i % as.length], bs[i % bs.length]);
    s += (m.e === undefined ? "u" : "d") + ("b" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const base25 = { b: 0.5, a: 7, width: 0.5 };
function make25(p, q, i) {
  const base = base25;
  return Object.assign({}, p, q);
}
function f25(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show(make25(as[i % as.length], bs[i % bs.length], i)) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c25", () =>
  f25(
    [undefined, { c: 7 }, { c: undefined, d: "t", e: undefined, b: { q: 1 } }, { c: null }, {}],
    [
      { c: true, d: 82 },
      {
        get a() {
          reads++;
          return 11;
        },
        b: 2,
      },
      { a: -0 },
      { b: 38 },
    ],
    6,
  ),
);
const as26 = [
    { y: "t", a: 1, c: [1], width: undefined },
    { y: 74 },
    { a: null, b: { q: 1 }, y: 1 },
    { width: [1], d: "t", c: "long text" },
    { a: 0.5 },
  ],
  bs26 = [
    { c: 1e10, b: "t" },
    { y: 7, width: 7, a: 1 },
    { width: 7, b: -0, a: 78, y: 1e10 },
  ],
  base26 = { x: 7, width: null };
function f26(n) {
  const as = as26,
    bs = bs26,
    base = base26;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push(Object.assign({}, base));
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c26", () => f26(6));
attempt("c27", () => {
  const as = [{ a: "long text", width: { q: 1 }, y: 7, e: 0.5 }, { width: 1, c: 2, e: 0.5 }, {}],
    bs = [
      { y: -0, x: "long text" },
      { c: { q: 1 }, y: null, x: "long text" },
      { e: "t", b: [1], a: undefined },
    ],
    base = { y: [1], d: 18 };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({}, p));
  for (const m of all) s += show(m);
  return s + show(last);
});
class C28 {
  constructor(p, i) {
    this.style = { ...base28, ...p };
    this.i = i;
  }
}
const base28 = { x: 30, e: true, c: 1 };
function f28(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C28(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c28", () =>
  f28([{ width: null, b: { q: 1 }, x: null, a: true }, { e: 7 }, { x: 2, a: 0.5, width: 7, b: 46 }, {}], 8),
);
const as29 = [{ b: 7, a: { q: 1 } }, { b: 7, a: null }, {}, { c: -0, a: null }, { c: true, a: 2 }],
  bs29 = [{ width: true, y: 1 }, Symbol("q")],
  base29 = { a: { q: 1 } };
function f29(n) {
  const as = as29,
    bs = bs29,
    base = base29;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { ...as[i % as.length], ...bs[i % bs.length] };
    s += (m.x === undefined ? "u" : "d") + ("x" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c29", () => f29(6));
attempt("c30", () => {
  const as = [
      { a: 7, b: 30, c: 1e10 },
      { a: 7, b: 30, c: 1e10 },
      { a: 7, b: 30, c: 1e10 },
      { a: 7, b: 30, c: 1e10 },
      { a: 7, b: 30, c: 1e10 },
    ],
    bs = [{}, { a: true, y: [1], d: undefined }, { x: true }, { x: true, width: { q: 1 } }, undefined],
    base = { x: null, y: 65, b: 1e10 };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({}, p, bs[i % bs.length]));
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c31", () => {
  const as = [
      { y: undefined, d: true, b: 64 },
      Object.create({ a: 1, inherited: 2 }, { b: { value: 2, enumerable: true }, c: { value: 3, enumerable: false } }),
      { y: undefined, b: "long text", a: 1 },
      { a: true, b: "long text", width: 0.5 },
    ],
    bs = [{ a: 1, b: undefined }, { x: 1 }, { a: 1e10, c: [1], width: true }, {}, undefined],
    base = { c: -0, d: null, b: null, a: null };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    s += show({ ...bs[i % bs.length], ...base }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c32", () => {
  const as = [
      {},
      { y: undefined, c: 1, d: -0 },
      { x: 1, c: undefined, d: null, y: { q: 1 } },
      { c: 0.5, e: null, width: 7 },
      { a: 7 },
    ],
    bs = [{ c: { q: 1 } }, {}, { x: { q: 1 } }, { e: 1e10, x: [1], y: 1 }, { a: [1], e: -0, b: 0.5, y: undefined }],
    base = { d: undefined, width: null, a: [1] };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    s += show({ ...as[i % as.length] }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const as33 = [{ e: { q: 1 } }, { c: undefined }, { width: 25, c: undefined, b: 2 }],
  bs33 = [undefined, { d: 11 }],
  base33 = {};
function f33(n) {
  const as = as33,
    bs = bs33,
    base = base33;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push({ ...as[i % as.length], ...base });
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c33", () => f33(6));
attempt("c34", () => {
  const as = [{}, { x: 1e10 }],
    bs = [
      { width: -0, a: "long text", y: undefined },
      {},
      {},
      { c: 68, b: 1e10, x: 7, a: true },
      { e: 2, y: 0.5, a: 1e10, c: 7 },
    ],
    base = {};
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length]);
    s += (m.y === undefined ? "u" : "d") + ("c" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c35", () => {
  const as = [null, {}, {}, { e: 7 }],
    bs = [
      { b: -0, width: 7, e: -0 },
      { e: 2, width: 77, y: 1e10 },
      new Date(0),
      {},
      { a: 7, y: 1, c: { q: 1 }, x: [1] },
    ],
    base = {};
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    const m = { ...as[i % as.length], ...bs[i % bs.length] };
    m.c = i;
    delete m.x;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const base36 = { a: { q: 1 }, e: 17, y: "t" };
function make36(p, q, i) {
  const base = base36;
  return { ...p, ...q, ...base36 };
}
function f36(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = make36(as[i % as.length], bs[i % bs.length], i);
    s += one(m.y, 0) + one(m.x, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c36", () =>
  f36(
    [{ y: 72, e: 2, d: "long text" }, { b: 7 }, { c: "t" }, Object.freeze({ a: 1, b: 2 })],
    [{ b: "t" }, {}, {}, { x: "long text", c: 80, e: 1, y: 1e10 }],
    8,
  ),
);
attempt("c37", () => {
  const as = [
      { a: 73, b: "t", c: -0 },
      { a: 73, b: "t", c: -0 },
      { a: 73, b: "t", c: -0 },
    ],
    bs = [{ d: 1e10, y: -0, a: 0.5, x: 1e10 }, { a: "t", d: null, y: [1] }, { d: 66, x: true }, undefined, {}],
    base = { width: 1e10, d: null, y: true };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    s += show(Object.assign({}, base, as[i % as.length], { b: i })) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const as38 = [undefined, {}, { d: { q: 1 } }],
  bs38 = [
    { a: 1e10, b: [1], c: [1] },
    { a: 1e10, b: [1], c: [1] },
    { a: 1e10, b: [1], c: [1] },
  ],
  base38 = { width: undefined, c: undefined, d: -0, x: 1e10 };
function f38(n) {
  const as = as38,
    bs = bs38,
    base = base38;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show({ d: i, ...bs[i % bs.length], ...as[i % as.length] }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c38", () => f38(8));
class C39 {
  constructor(p, i) {
    this.style = { ...base39, ...p };
    this.i = i;
  }
}
const base39 = { width: { q: 1 }, d: { q: 1 }, y: [1], e: "t" };
function f39(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C39(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c39", () => f39([{ a: 7 }, {}, { c: null, a: 0.5 }, { a: undefined }, { a: null, b: 0.5 }], 8));
class C40 {
  constructor(p, i) {
    this.style = { ...base40, ...p };
    this.i = i;
  }
}
const base40 = { e: 4, x: null };
function f40(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C40(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c40", () =>
  f40(
    [
      undefined,
      { d: 7 },
      { y: "t", c: "t", width: 1 },
      { c: true, a: "long text", e: 0.5, d: -0 },
      { b: undefined, e: { q: 1 } },
    ],
    6,
  ),
);
class C41 {
  constructor(p, i) {
    this.style = { ...base41, ...p };
    this.i = i;
  }
}
const base41 = { x: "long text", e: undefined, width: true };
function f41(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C41(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c41", () => f41([{ c: { q: 1 }, d: 0.5, y: 0.5, x: 0.5 }, { width: true, c: 7 }, undefined], 4));
const as42 = [{ d: 1, c: 24, y: 2 }, { y: 48, d: undefined, width: "t" }, undefined, {}],
  bs42 = [{}, { x: 7, b: "t" }, new Below(), {}],
  base42 = { a: [1], d: 2 };
function f42(n) {
  const as = as42,
    bs = bs42,
    base = base42;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    last = { ...bs[i % bs.length], a: i };
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c42", () => f42(8));
const base43 = { c: 8 };
function make43(p, q, i) {
  const base = base43;
  return { ...p, d: i };
}
function f43(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show(make43(as[i % as.length], bs[i % bs.length], i)) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c43", () =>
  f43(
    [
      { a: "t", d: 0.5, b: { q: 1 } },
      { x: 7 },
      { y: null, a: "long text", c: null, d: { q: 1 } },
      { a: 1e10, b: 12, d: true },
    ],
    [{ a: 85 }, { a: -0 }, { a: 0.5 }],
    6,
  ),
);
attempt("c44", () => {
  const as = [{ y: true, x: 7, c: [1] }, {}, {}],
    bs = [
      { a: [1], b: 7, c: 26 },
      { a: [1], b: 7, c: 26 },
      { a: [1], b: 7, c: 26 },
      { a: [1], b: 7, c: 26 },
    ],
    base = { c: 2, d: 1 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    const m = { ...as[i % as.length], c: i };
    m.a = i;
    delete m.b;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const as45 = [
    { a: { q: 1 }, b: 7, c: true },
    { a: { q: 1 }, b: 7, c: true },
    { a: { q: 1 }, b: 7, c: true },
  ],
  bs45 = [
    { e: "long text", c: "t", b: null, a: 39 },
    {},
    { x: null, e: undefined },
    { y: 73, c: undefined, d: 0.5, x: 7 },
  ],
  base45 = { d: { q: 1 }, width: "t" };
function f45(n) {
  const as = as45,
    bs = bs45,
    base = base45;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length], base);
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c45", () => f45(6));
class C46 {
  constructor(p, i) {
    this.style = { ...base46, ...p };
    this.i = i;
  }
}
const base46 = { width: undefined, y: 2 };
function f46(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C46(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c46", () =>
  f46(
    [
      { d: 0.5, e: 45 },
      Object.create({ a: 1, inherited: 2 }, { b: { value: 2, enumerable: true }, c: { value: 3, enumerable: false } }),
      { e: 0.5, x: undefined },
      { d: 0.5 },
    ],
    6,
  ),
);
const as47 = [{}, { y: 0.5 }, { b: "long text", width: "t", x: 1 }, { a: undefined, width: true, b: 2 }],
  bs47 = [
    { a: 1e10, b: "long text", c: undefined },
    { a: 1e10, b: "long text", c: undefined },
    { a: 1e10, b: "long text", c: undefined },
    { a: 1e10, b: "long text", c: undefined },
    { a: 1e10, b: "long text", c: undefined },
  ],
  base47 = { x: 1, a: true, d: 7, c: 0.5 };
function f47(n) {
  const as = as47,
    bs = bs47,
    base = base47;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length]);
    m.b = i;
    delete m.c;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c47", () => f47(6));
attempt("c48", () => {
  const as = [
      { a: undefined, b: undefined },
      { a: 0.5, b: -0 },
      { c: 1e10, a: "t" },
    ],
    bs = [
      { b: -0, a: 7 },
      { c: null, a: 26 },
      { c: 1, a: "t" },
      { b: undefined, a: 2 },
      { a: 1e10, b: [1] },
    ],
    base = { width: [1], x: [1] };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p, x: i }));
  for (const m of all) s += show(m);
  return s + show(last);
});
const base49 = { e: 7, a: true, x: 1 };
function make49(p, q, i) {
  const base = base49;
  return { ...p, d: i };
}
function f49(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push(make49(as[i % as.length], bs[i % bs.length], i));
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c49", () =>
  f49(
    [null, { x: [1] }, { b: { q: 1 }, y: true }, { x: 1e10 }, { y: 2, c: true }],
    [
      { width: undefined, x: "long text", a: "t" },
      { a: 1e10, y: null, b: null },
    ],
    8,
  ),
);
class C50 {
  constructor(p, i) {
    this.style = { ...base50, ...p };
    this.i = i;
  }
}
const base50 = { y: 7, a: 0.5, e: -0 };
function f50(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C50(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c50", () => f50([undefined, { d: 2 }, { y: 7, c: [1], e: 1e10, d: 2 }, {}, { width: -0 }], 6));
const as51 = [{ c: null, a: "t" }, {}],
  bs51 = [
    { a: undefined, b: -0, c: 1e10 },
    { a: undefined, b: -0, c: 1e10 },
    { a: undefined, b: -0, c: 1e10 },
    { a: undefined, b: -0, c: 1e10 },
    { a: undefined, b: -0, c: 1e10 },
  ],
  base51 = {};
function f51(n) {
  const as = as51,
    bs = bs51,
    base = base51;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show(Object.assign({}, base, as[i % as.length], { c: i })) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c51", () => f51(8));
const as52 = [{}, {}, { width: -0, y: 2 }, { b: "t" }, {}],
  bs52 = [{ b: { q: 1 } }, { d: null, a: 1, b: 0.5 }],
  base52 = {};
function f52(n) {
  const as = as52,
    bs = bs52,
    base = base52;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { ...as[i % as.length], ...bs[i % bs.length] };
    s += (m.d === undefined ? "u" : "d") + ("y" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c52", () => f52(6));
class C53 {
  constructor(p, i) {
    this.style = { ...base53, ...p };
    this.i = i;
  }
}
const base53 = { width: { q: 1 }, a: 7 };
function f53(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C53(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c53", () =>
  f53(
    [{ width: true }, {}, { y: 92, width: true }, { d: true, x: 1e10 }, { width: "t", a: undefined, b: -0, d: 1e10 }],
    6,
  ),
);
class C54 {
  constructor(p, i) {
    this.style = { ...base54, ...p };
    this.i = i;
  }
}
const base54 = {};
function f54(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C54(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c54", () => f54([{}, {}, {}, { d: true, y: 46 }], 8));
const as55 = [
    { e: undefined, c: 1 },
    { y: 21, e: "t", c: [1], d: "t" },
    {},
    { e: 0.5, c: undefined, x: 1e10, width: true },
    { y: 0.5, e: true, c: 1e10, x: "t" },
  ],
  bs55 = [
    { a: null, b: 0.5, c: true },
    { a: null, b: 0.5, c: true },
    { a: null, b: 0.5, c: true },
  ],
  base55 = { y: undefined };
function f55(n) {
  const as = as55,
    bs = bs55,
    base = base55;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, bs[i % bs.length], as[i % as.length]);
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c55", () => f55(4));
const as56 = [
    { a: -0, b: 2, c: 78 },
    { a: -0, b: 2, c: 78 },
    { a: -0, b: 2, c: 78 },
  ],
  bs56 = [{ e: { q: 1 }, d: 32, a: { q: 1 } }, { e: 2, y: 1 }, {}, { c: [1], a: 72 }, { b: 18, d: 7 }],
  base56 = { d: 1, width: -0, b: 1e10 };
function f56(n) {
  const as = as56,
    bs = bs56,
    base = base56;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { ...as[i % as.length] };
    s += one(m.width, 0) + one(m.x, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c56", () => f56(8));
class C57 {
  constructor(p, i) {
    this.style = { ...base57, ...p };
    this.i = i;
  }
}
const base57 = { x: 7 };
function f57(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C57(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c57", () =>
  f57(
    [
      { a: true, b: undefined, c: 1e10 },
      { a: true, b: undefined, c: 1e10 },
      { a: true, b: undefined, c: 1e10 },
      { a: true, b: undefined, c: 1e10 },
      { a: true, b: undefined, c: 1e10 },
    ],
    6,
  ),
);
class C58 {
  constructor(p, i) {
    this.style = { ...base58, ...p };
    this.i = i;
  }
}
const base58 = { e: [1] };
function f58(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C58(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c58", () => f58([{ c: "t", e: 0.5, a: "t", y: [1] }, {}], 6));
const as59 = [
    { a: 2, b: 7, c: 2 },
    { a: 2, b: 7, c: 2 },
    { a: 2, b: 7, c: 2 },
    { a: 2, b: 7, c: 2 },
    { a: 2, b: 7, c: 2 },
  ],
  bs59 = [
    { e: "t" },
    undefined,
    { y: 1, a: [1], b: { q: 1 }, width: { q: 1 } },
    { width: null, e: { q: 1 }, a: "long text", x: null },
    { c: true },
  ],
  base59 = { d: "long text", a: "long text", y: 26, b: 2 };
function f59(n) {
  const as = as59,
    bs = bs59,
    base = base59;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    last = { ...as[i % as.length], width: i, ...bs[i % bs.length], width: 2 };
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c59", () => f59(6));
attempt("c60", () => {
  const as = [
      { a: 78, b: undefined, c: undefined },
      { a: 78, b: undefined, c: undefined },
      { a: 78, b: undefined, c: undefined },
    ],
    bs = [
      { width: undefined, b: 0.5 },
      (() => {
        const o = { a: 1, b: 2 };
        Object.setPrototypeOf(o, { b: 7, e: 8 });
        return o;
      })(),
      { b: [1], y: 7 },
      { a: true, width: 1e10, c: 1e10, y: -0 },
    ],
    base = { d: -0, a: -0 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    last = { ...bs[i % bs.length], b: i };
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const as61 = [undefined, { y: 28 }],
  bs61 = [
    { c: "long text", d: { q: 1 } },
    { x: true, a: true, e: 0.5 },
    { c: [1], y: "long text", b: undefined, a: [1] },
  ],
  base61 = { d: "long text", y: "long text", b: 2 };
function f61(n) {
  const as = as61,
    bs = bs61,
    base = base61;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    last = Object.assign({}, base, as[i % as.length], { c: i });
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c61", () => f61(8));
attempt("c62", () => {
  const as = [{ a: { q: 1 }, b: 0.5 }, { a: 1e10 }, {}],
    bs = [null, { y: 1, x: 0.5 }, { x: 0.5, y: 1 }],
    base = { c: 68, y: { q: 1 } };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    const m = { ...bs[i % bs.length], ...base, ...as[i % as.length] };
    s += one(m.b, 0) + one(m.x, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
class C63 {
  constructor(p, i) {
    this.style = { ...base63, ...p };
    this.i = i;
  }
}
const base63 = {};
function f63(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C63(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c63", () => f63([{}, { x: [1], c: 25, b: undefined, d: 50 }], 4));
const as64 = [{ a: "long text", e: "long text", c: 1 }, null],
  bs64 = [{}, { d: [1] }, { width: undefined, a: null, d: undefined, y: -0 }, { y: 1, c: [1], d: 45, a: 1e10 }],
  base64 = { c: 1e10, width: -0, y: { q: 1 }, x: "t" };
function f64(n) {
  const as = as64,
    bs = bs64,
    base = base64;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show({ ...as[i % as.length], ...bs[i % bs.length] }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c64", () => f64(6));
attempt("c65", () => {
  const as = [
      { b: 7, x: "t", e: undefined, width: undefined },
      { d: "t", c: true, e: 2 },
      { e: 1e10, width: -0, y: null },
    ],
    bs = [{}, {}],
    base = { e: 7, b: { q: 1 }, width: 1 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    all.push({ ...as[i % as.length], ...bs[i % bs.length] });
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c66", () => {
  const as = [{}, { a: 0.5, e: null }, undefined],
    bs = [{ e: true, b: undefined }, {}],
    base = { d: undefined, a: 7 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    s += show(Object.assign({}, as[i % as.length], bs[i % bs.length], base)) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const as67 = [
    { a: 1e10, b: 0.5, c: undefined },
    { a: 1e10, b: 0.5, c: undefined },
    { a: 1e10, b: 0.5, c: undefined },
    { a: 1e10, b: 0.5, c: undefined },
  ],
  bs67 = [{ x: 1, width: 1, b: "long text", c: undefined }, {}],
  base67 = { a: "t", d: undefined, b: "long text" };
function f67(n) {
  const as = as67,
    bs = bs67,
    base = base67;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { ...as[i % as.length], c: i };
    s += (m.y === undefined ? "u" : "d") + ("d" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c67", () => f67(4));
const as68 = [{ d: 1e10, b: true, y: -0, a: 2 }, { c: 1e10, a: 30 }, { e: "t", width: null, d: 1 }, { width: -0 }],
  bs68 = [
    { a: null, b: 84, c: 7 },
    { a: null, b: 84, c: 7 },
    { a: null, b: 84, c: 7 },
    { a: null, b: 84, c: 7 },
    { a: null, b: 84, c: 7 },
  ],
  base68 = { c: 0.5 };
function f68(n) {
  const as = as68,
    bs = bs68,
    base = base68;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length]);
    s += (m.b === undefined ? "u" : "d") + ("width" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c68", () => f68(6));
attempt("c69", () => {
  const as = [
      { y: null, e: "t", x: 0.5 },
      true,
      { e: "long text", y: 0.5, width: "long text", d: 7 },
      { a: 2, b: 0.5 },
    ],
    bs = [{ e: 0.5 }, new Date(0)],
    base = { x: -0, c: undefined };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    const m = Object.assign({}, as[i % as.length], bs[i % bs.length], base);
    m.a = i;
    delete m.d;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c70", () => {
  const as = [{}, { c: null, a: "long text" }, { b: -0, a: null }, { a: 1e10, b: 0.5 }, { c: [1], a: "t" }],
    bs = [
      { width: 10, a: 1, e: 7, y: 0.5 },
      { a: 0.5, c: null, e: "long text" },
    ],
    base = { d: true, x: "t" };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({ width: i, d: 0 }, p, bs[i % bs.length]));
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c71", () => {
  const as = [{ c: 1e10, y: [1], d: 1e10, b: -0 }, { d: 0.5 }, undefined],
    bs = [{}, {}, { a: 1e10 }, { b: true, a: { q: 1 } }],
    base = { y: 7, c: true, e: { q: 1 } };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p }));
  for (const m of all) s += show(m);
  return s + show(last);
});
const as72 = [
    { b: 1e10, y: 50, width: [1], a: 1 },
    { e: [1] },
    { e: 2, c: true, y: "t", a: -0 },
    { y: "t" },
    { y: undefined, b: [1], e: 65, d: 76 },
  ],
  bs72 = [{ a: { q: 1 }, x: 2 }, { a: [1] }],
  base72 = { x: 2, a: 1 };
function f72(n) {
  const as = as72,
    bs = bs72,
    base = base72;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { d: i, ...as[i % as.length], ...bs[i % bs.length] };
    s += one(m.a, 0) + one(m.y, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c72", () => f72(4));
const as73 = [{ e: -0, d: 0.5 }, {}, { c: 1e10, x: [1] }],
  bs73 = [{ e: { q: 1 }, d: 0.5 }, { c: 0.5, x: 7 }, {}, { a: [1], x: 1, y: -0 }],
  base73 = { c: 1 };
function f73(n) {
  const as = as73,
    bs = bs73,
    base = base73;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push(Object.assign({}, base));
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c73", () => f73(4));
const as74 = [
    {},
    { e: { q: 1 }, c: true, b: { q: 1 }, x: [1] },
    { e: "long text", a: [1], b: 7 },
    { a: 1 },
    { c: 2, e: 7, x: undefined, width: 2 },
  ],
  bs74 = [{ y: [1], width: { q: 1 }, d: [1], c: 1e10 }, {}, { e: 0.5 }, { e: null }],
  base74 = { x: undefined, d: true, y: "long text" };
function f74(n) {
  const as = as74,
    bs = bs74,
    base = base74;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = { ...as[i % as.length], ...bs[i % bs.length], ...base };
    m.c = i;
    delete m.y;
    m.added = 1;
    s += show(m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c74", () => f74(4));
attempt("c75", () => {
  const as = [{ e: undefined, c: { q: 1 }, x: "long text" }, null],
    bs = [undefined, { a: [1], c: undefined, width: [1], y: 0.5 }, { b: 7 }],
    base = { a: 41 };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => ({ ...p, d: i }));
  for (const m of all) s += show(m);
  return s + show(last);
});
class C76 {
  constructor(p, i) {
    this.style = { ...base76, ...p };
    this.i = i;
  }
}
const base76 = { b: 1, a: 7, e: 23, d: 1e10 };
function f76(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C76(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c76", () => f76([{ c: 2 }, { d: 0.5, a: 0.5, b: 61 }], 8));
attempt("c77", () => {
  const as = [{ b: 1e10 }, { width: 2 }, {}, { a: 2 }, { x: 1e10, width: 1e10, c: 0.5, e: -0 }],
    bs = [{ width: -0, c: -0, b: -0 }, {}, {}],
    base = { y: [1], c: 1, d: 7, b: undefined };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({ b: i, c: 0 }, p, bs[i % bs.length]));
  for (const m of all) s += show(m);
  return s + show(last);
});
const as78 = [
    { a: 2, width: "t", y: "long text" },
    { x: -0, c: 1, e: null },
    { x: "long text", b: "long text", y: 2, c: "t" },
    Symbol("q"),
  ],
  bs78 = [
    { a: true, e: 1e10, y: "t" },
    { x: [1], c: "long text", a: undefined },
    Object.defineProperty({ a: 1, b: 2 }, "a", { enumerable: false }),
    { e: { q: 1 } },
  ],
  base78 = { c: 2, width: 1e10, e: null };
function f78(n) {
  const as = as78,
    bs = bs78,
    base = base78;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show(Object.assign({ a: i, x: 0 }, as[i % as.length], bs[i % bs.length])) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c78", () => f78(6));
class C79 {
  constructor(p, i) {
    this.style = { ...base79, ...p };
    this.i = i;
  }
}
const base79 = { b: null, a: "long text", x: -0, e: 2 };
function f79(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C79(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c79", () => f79([{ c: 0.5, y: "long text" }, undefined, { d: "long text", a: 0.5, width: true }], 8));
attempt("c80", () => {
  const as = [
      { a: true, x: true, c: 1 },
      { x: -0, c: "t", d: 2 },
      { x: 53, c: true, e: undefined },
    ],
    bs = [
      { a: 1, b: undefined, c: [1] },
      { a: 1, b: undefined, c: [1] },
      { a: 1, b: undefined, c: [1] },
    ],
    base = { d: 1e10 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    s += show(Object.assign({}, as[i % as.length])) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c81", () => {
  const as = [{ a: 35 }, { a: 1 }, { a: -0, b: undefined }],
    bs = [
      { a: "long text", b: 1e10, c: 1 },
      { a: "long text", b: 1e10, c: 1 },
      { a: "long text", b: 1e10, c: 1 },
    ],
    base = { e: 2, c: 84, width: "t" };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({}, p, bs[i % bs.length], base));
  for (const m of all) s += show(m);
  return s + show(last);
});
const base82 = {};
function make82(p, q, i) {
  const base = base82;
  return Object.assign({}, p, q);
}
function f82(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const m = make82(as[i % as.length], bs[i % bs.length], i);
    let t = "";
    for (const k in m) t += k + one(m[k], 1);
    s += t;
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c82", () =>
  f82(
    [{ y: "t", b: { q: 1 }, a: true, e: 2 }, {}, { a: 7, x: { q: 1 } }],
    [{ y: "long text" }, { e: 2 }, { b: 1, a: null, width: true, x: 50 }, { c: 0.5, b: "long text", x: 0.5 }, null],
    8,
  ),
);
attempt("c83", () => {
  const as = [
      { a: [1], b: 19, c: [1] },
      { a: [1], b: 19, c: [1] },
      { a: [1], b: 19, c: [1] },
    ],
    bs = [{ b: "t", a: 2 }, {}, { c: true, a: "long text" }],
    base = { e: "long text" };
  let s = "",
    last = null;
  const all = as.concat(as).map((p, i) => Object.assign({}, p, bs[i % bs.length], base));
  for (const m of all) s += show(m);
  return s + show(last);
});
attempt("c84", () => {
  const as = [{}, {}, function () {}, { e: [1], x: "long text" }, { b: 1, a: undefined }],
    bs = [{}, "xy"],
    base = {};
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 6; i++) {
    last = { ...as[i % as.length], width: i, ...bs[i % bs.length], y: 2 };
    s += Object.keys(last).join();
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const as85 = [
    { a: 65, b: null, c: 7 },
    { a: 65, b: null, c: 7 },
  ],
  bs85 = [{ x: "t", b: "long text" }, {}, function () {}, { b: -0, d: null, width: -0, y: "t" }, {}],
  base85 = { d: 0.5, b: [1], width: "long text" };
function f85(n) {
  const as = as85,
    bs = bs85,
    base = base85;
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    s += show({ ...as[i % as.length], ...bs[i % bs.length], ...base }) + ";";
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c85", () => f85(4));
attempt("c86", () => {
  const as = [{ a: 32 }, { b: 1, a: true }, { a: 2 }, { b: "long text", a: 2 }],
    bs = [
      { a: undefined, b: 94, c: 0.5 },
      { a: undefined, b: 94, c: 0.5 },
    ],
    base = { b: undefined, c: 1 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    all.push(Object.assign({}, as[i % as.length], bs[i % bs.length], base));
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
const base87 = { e: true, b: 0.5 };
function make87(p, q, i) {
  const base = base87;
  return Object.assign({}, p, q);
}
function f87(as, bs, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    all.push(make87(as[i % as.length], bs[i % bs.length], i));
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c87", () =>
  f87(
    [
      { a: null, b: 7, c: 0.5 },
      { a: null, b: 7, c: 0.5 },
      { a: null, b: 7, c: 0.5 },
      { a: null, b: 7, c: 0.5 },
    ],
    [{ a: { q: 1 } }, { b: [1], a: true }],
    6,
  ),
);
class C88 {
  constructor(p, i) {
    this.style = { ...base88, ...p };
    this.i = i;
  }
}
const base88 = { d: null, b: 49 };
function f88(as, n) {
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < n; i++) {
    const o = new C88(as[i % as.length], i);
    all.push(o.style);
    s += one(o.style.a, 0);
  }
  for (const m of all) s += show(m);
  return s + show(last);
}
attempt("c88", () =>
  f88(
    [
      { c: { q: 1 }, y: undefined },
      { y: "long text", x: [1], a: null },
      { width: true, a: 7, y: 1 },
      { width: 2 },
      true,
    ],
    8,
  ),
);
attempt("c89", () => {
  const as = [{}, { c: "t", a: -0 }, { a: 1e10 }, { a: 7 }],
    bs = [
      { c: 1, a: 21 },
      { c: { q: 1 }, a: 1 },
      { a: 7, b: undefined },
      { c: 2, a: true },
    ],
    base = { y: 7, c: null, x: 1, b: 1e10 };
  let s = "",
    last = null;
  const all = [];
  for (let i = 0; i < 4; i++) {
    const m = Object.assign({}, as[i % as.length]);
    s += (m.e === undefined ? "u" : "d") + ("a" in m);
  }
  for (const m of all) s += show(m);
  return s + show(last);
});
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, digest);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
