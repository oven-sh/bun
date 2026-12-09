// Methods, getters, setters and constructors of many classes at one place, while the classes change.
"use strict";
const S = Symbol("s");
function show(name, f, n = 4000) {
  let h = 0;
  for (let i = 0; i < n; i++) {
    let v;
    try { v = f(i); } catch (e) { v = "!" + e.name; }
    for (const c of String(v)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  }
  console.log(name, h);
}
const kind = k => new Function("S", `"use strict"; return class K${k} { constructor(x = ${k}) { this.x = x; } m(a) { return this.x + a + ${k}; } get g() { return this.x * ${k}; }
  set s(v) { this.x = v + ${k}; } [S]() { return ${k}; } get [Symbol.toStringTag]() { return "t${k}"; } }`)(S);
function scene(name, count, text, change) {
  const kinds = Array.from({ length: count }, (_, k) => kind(k)), all = kinds.map(K => new K()), use = new Function("o", "i", "S", "all", `"use strict"; return ${text}; // ${name}`);
  show(name + " " + text, i => {
    if (i > 2500 && i % 100 === 0) change(all, kinds, (i / 100) % count, i);
    return use(all[(i * 7) % count], i, S, all);
  });
}
const changes = {
  nothing() {},
  "written over"(all, kinds, k, i) { kinds[k].prototype.m = kinds[k].prototype[S] = () => "new" + i; },
  "defined anew"(all, kinds, k, i) { for (const key of ["m", "g", "s", S]) Object.defineProperty(kinds[k].prototype, key, { get: () => () => "got" + i, set(v) { this.x = -v; }, configurable: true }); },
  "turned to data"(all, kinds, k, i) { for (const key of ["m", "g", "s"]) Object.defineProperty(kinds[k].prototype, key, { value: i, writable: i % 200 === 0, configurable: true }); },
  "half of it"(all, kinds, k) { Object.defineProperty(kinds[k].prototype, "g", { get: undefined }), Object.defineProperty(kinds[k].prototype, "s", { set: undefined }); },
  native(all, kinds, k) { kinds[k].prototype.m = Math.abs, Object.defineProperty(kinds[k].prototype, "g", { get: Object.prototype.valueOf }); },
  deleted(all, kinds, k) { for (const key of ["m", "g", "s", S]) delete kinds[k].prototype[key]; },
  shadowed(all, kinds, k, i) { for (const key of ["m", "g", "s", S]) Object.defineProperty(all[k], key, { value: () => "own" + i, writable: true }); },
  "another prototype"(all, kinds, k) { Object.setPrototypeOf(all[k], kinds[(k + 1) % kinds.length].prototype); },
  "one in between"(all, kinds, k, i) { const p = Object.create(kinds[k].prototype); all[k] = Object.assign(Object.create(p), { x: 1 }), all[k].m(1), all[k].g, (all[k].s = 2); if (i % 200) p.m = () => "between"; },
  "a proxy above"(all, kinds, k) { Object.setPrototypeOf(all[k], new Proxy(kinds[k].prototype, { get: (t, key) => () => "proxy " + String(key), set: () => true })); },
  "no object"(all, kinds, k, i) { all[k] = [5, "text", null, [1], () => 1, new Map()][(i / 100) % 6]; },
  "a table"(all, kinds, k, i) { const o = all[k]; for (let n = 0; n < 80; n++) o["p" + n] = n; delete o.p3, o.m(1), o.g; if (i % 200) Object.defineProperty(o, "m", { value: () => "late" }); },
};
for (const name in changes) for (const text of ["o.m(i)", "o.g", "(o.s = i, o.x)", "o[S]()", "typeof o.m", "o.m && o.m(1) + o.m(2)", "new o.constructor(i).x"]) scene(name, 20, text, changes[name]);
for (const text of ["o.m(i)", "o.g", "(o.s = i, o.x)", "new o.constructor().x"]) scene("very many", 300, text, changes["written over"]);

const kinds = Array.from({ length: 20 }, (_, k) => kind(k)), fresh = [];
const other = function (a) { return "other" + a; };
function meanwhile(o, p, f) {
  const before = p.m;
  return [o.m((p.m = f) === before), o.m(0)];
}
show("while the arguments are worked out", i => {
  if (i % 50 === 0) fresh[0] = kind(i);
  const K = i % 10 === 0 ? fresh[0] : kinds[i % 20];
  return meanwhile(new K(), K.prototype, i % 50 === 20 ? other : K.prototype.m);
});
const makers = [...kinds, function Old(x) { this.x = x; }, function Gives() { return { x: "given" }; }, class extends kinds[0] { y = 1; }, Number, () => 1, kinds[1].bind(null, 9), new Proxy(kinds[2], {}), 7];
show("new", i => new makers[i < 2500 ? i % 20 : i % makers.length](i).x);
const alike = Array.from({ length: 40 }, (_, k) => new Function("a", "return a + " + k));
show("functions", i => (i > 3900 ? makers : alike)[i % 28](i));

// What is made where it cannot be foreseen
const where = e => e.stack.split("\n").filter(line => /^\s+at /.test(line)).map(line => line.trim().replace(/[(]?[^ (]*[/]/, "").replace(/:\d+[)]?$/, "")).slice(0, 3).join();
const texts = [
  k => `class A { constructor(x) { this.x = x; this.k = ${k}; } }`,
  k => `class B extends Base { constructor(x) { super(x); this.k = ${k}; } }`,
  k => `class C extends Base { k = ${k}; }`,
  k => `class D { constructor(...all) { this.x = all.length; this.k = ${k}; } }`,
  k => `function E(x) { this.x = arguments.length; this.k = ${k}; }`,
  k => `function F(x, y = ${k}) { this.x = x; this.k = y; }`,
  k => `class G { constructor(x) { if (x % 501 === 500) throw new Error("thrown"); this.x = x; this.k = ${k}; } }`,
  k => `function H(x) { this.x = x % 499 === 498 ? where(new Error("seen")) : x; this.k = ${k}; }`,
  k => `class I extends Array { constructor(x) { super(); this.x = x; this.k = ${k}; } }`,
  k => `class J extends Error { constructor(x) { super("m"); this.x = x % 503 === 502 ? where(this) : x; this.k = ${k}; } }`,
  k => `class K { constructor(x) { this.x = new.target.name; this.k = ${k}; } }`,
  k => `function L(x) { this.k = ${k}; return x % 7 ? x : { x: "other", k: 0 }; }`,
  k => `class M extends Base { constructor(x) { if (x % 497 === 496) return 1; super(x); this.k = ${k}; } }`,
  k => `function N(x) { this.x = N.caller === null ? "none" : N.caller.name; this.k = ${k}; }`,
  k => `class O { #p = ${k}; constructor(a, b, c, d, e) { this.x = e; this.k = this.#p; } }`,
  k => `function P(x) { const e = {}; if (x % 495 === 494) Error.captureStackTrace(e, P); this.x = e.stack ? where(e) : x; this.k = ${k}; }`,
];
class Base { constructor(x) { this.x = x; } }
const made = Array.from({ length: 32 }, (_, k) => new Function("Base", "where", "return " + texts[k % texts.length](k))(Base, where));
const sites = ["new K()", "new K(i)", "new K(i, i)", "new K(i & 1 ? i : i / 2, 'a', i)", "new K(i, 1, 2, 3)", "new K(i, 1, 2, 3, 4)"];
for (const site of sites) {
  const make = new Function("K", "i", "where", `try { const o = ${site}; return [o.x, o.k, o instanceof K, Object.keys(o)].join(); } catch (e) { return e.name + where(e); }`);
  show(site, i => make(made[(i * 5) % made.length], i, where), 12000);
}
const make = new Function("K", "i", "const o = new K(i); return [o.x, o.k, o.late, o.constructor === K].join();");
show("while they change", i => {
  const K = made[(i * 3) % made.length];
  if (i > 6000 && i % 97 === 0) {
    const how = (i / 97) % 5;
    if (how === 0) K.prototype.late = i;
    else if (how === 1 && !/^class/.test(K)) K.prototype = { late: -i };
    else if (how === 2) Object.defineProperty(K.prototype, "k", { set(v) {}, get: () => "got", configurable: true });
    else if (how === 3 && Object.getPrototypeOf(K) === Base) Object.setPrototypeOf(K, class { constructor() { this.x = "another base"; } });
    else delete K.prototype.k;
  }
  return make(K, i);
}, 12000);
