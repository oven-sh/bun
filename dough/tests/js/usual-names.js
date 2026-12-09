// names of errors, additions by name, keys of maps, appends
const out = []; const show = v => JSON.stringify(v, (k, x) => x === undefined ? "U" : typeof x === "symbol" ? x.toString() : typeof x === "function" ? "F" : typeof x === "bigint" ? x + "n" : typeof x === "number" && !isFinite(x) ? String(x) : Object.is(x, -0) ? "-0" : x);
const N = 3000; function run(name, f) { let r, last, changes = []; for (let i = 0; i < N; i++) { try { r = show(f(i)); } catch (e) { r = e.name + ": " + e.message; } if (r !== last) changes.length < 12 && changes.push(i + "=" + r); last = r; } out.push(name + " " + changes.join(" ; ")); }
const fresh = t => t.split("").join(""), names = o => Object.getOwnPropertyNames(o).filter(k => !/^(original|source|line|column)/.test(k));
class A extends Error { constructor(m) { super(m); this.name = "A"; } } class B extends Error {} class C extends Error { name = "C"; length = 1; }
run("own name", i => { const e = new A("m"); return [e.name, String(e), names(e), Object.keys(e), e.stack.split("\n")[0]]; });
run("inherited name", i => { if (i === 1000) B.prototype.name = "B"; if (i === 1500) Object.defineProperty(B.prototype, "name", { get() { return "got"; }, configurable: true }); if (i === 2000) delete B.prototype.name; if (i === 2500) Error.prototype.name = "Other"; const r = new B("m").name; if (i === N - 1) Error.prototype.name = "Error"; return r; });
run("field", i => { const e = new C(); return [e.name, e.length, e.prototype, e.lastIndex, names(e)]; });
{ class D extends Error { constructor() { super(); this.name = "D"; } } run("setter above", i => { if (i === 2000) Object.defineProperty(D.prototype, "name", { set(v) { this.seen = v; }, get() { return "g"; } }); const e = new D(); return [e.name, e.seen, Object.keys(e)]; }); }
{ class D extends Error { constructor() { super(); this.name = "D"; } } run("read-only above", i => { if (i === 2000) Object.defineProperty(D.prototype, "name", { value: "ro" }); return new D().name; }); }
{ class P extends Error {} const set = o => { o.name = "set"; return o; }, get = o => [o.name, o.length, o.prototype === undefined];
  run("function below errors", i => { const o = i < 2000 || i & 1 ? new P() : Object.setPrototypeOf(function f(a, b) {}, P.prototype); return i < 2 || i > N - 3 ? [get(o), set(o).name, names(o)] : (get(o), set(o), 0); });
  run("made for errors", i => { const o = i < 2000 ? new P() : i < 2300 ? Reflect.construct(Function, ["a", "return 1"], P) : i < 2600 ? Reflect.construct(Array, [3], P) : i < 2800 ? Reflect.construct(RegExp, ["a"], P) : Reflect.construct(String, ["ab"], P); return [get(o), o.lastIndex, set(o).name]; });
  run("bound below errors", i => { const o = i < 2000 ? new P() : Function.prototype.bind.call(Object.setPrototypeOf(function g(a) {}, P.prototype)); return [get(o), set(o).name]; }); }
{ function Q() {} const f = Object.setPrototypeOf(function first() {}, Q.prototype), get = o => o.name; run("function first", i => get(i & 1 ? Reflect.construct(Error, [], Q) : Object.setPrototypeOf(function later() {}, Q.prototype)) === (i & 1 ? undefined : "later")); }
run("error above", i => { const e = new A("m"), o = Object.create(e); return [o.name, o.message, typeof o.stack]; });
run("moved", i => { const e = new Error(i & 1 ? "m" : undefined); Object.setPrototypeOf(e, A.prototype); e.name = "moved"; return [e.name, e instanceof A]; });
run("stack after name", i => { const e = new Error("m"); e.name = "N"; const s = typeof e.stack; e.name = "M"; e.code = 1; return [s, e.name, names(e)]; });
run("frozen", i => { "use strict"; const e = new Error("m"); if (i > 2000) Object.freeze(e); e.name = "N"; return e.name; });
run("deleted", i => { const e = new A("m"); delete e.name; const a = e.name; e.name = "again"; return [a, e.name]; });
run("dom", i => { const e = new DOMException("m", i < 2000 ? "AbortError" : "DataError"); e.name = "x"; return [e.name, e.code, e.message]; });
run("kinds", i => [new TypeError("a"), new RangeError("b"), new AggregateError([], "c"), new A("d"), new B("e"), { name: "o" }, function fn() {}, class K {}, [], /a/].map(e => e.name));
{ const K = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"], F = K.map(k => fresh(k + k));
  run("adds", i => { const o = {}; for (const k of K.slice(0, 1 + (i >> 9) * 2)) o[k] = 1; for (const k of F.slice(0, 2)) o[k] = 2; return o; });
  run("adds twice", i => { const o = {}; for (const k of ["a", "b", "a", "b"]) o[k] = (o[k] | 0) + 1; return o; });
  run("adds special", i => { const o = {}; for (const k of i < 1000 ? ["a"] : i < 1500 ? ["__proto__"] : i < 2000 ? ["5", "a", "1"] : i < 2500 ? ["toString"] : ["constructor", ""]) o[k] = K; return [Object.keys(o), Object.getPrototypeOf(o) === Object.prototype]; });
  run("adds closed", i => { "use strict"; const o = i < 2000 ? {} : Object.preventExtensions({}); for (const k of K.slice(0, 2)) o[k] = 1; return o; });
  run("adds closed sloppy", i => { const o = i < 2000 ? {} : Object.preventExtensions({}); for (const k of K.slice(0, 2)) o[k] = 1; return o; });
  run("adds setter", i => { if (i === 2000) Object.defineProperty(Object.prototype, "j", { set(v) { out.hit = v; }, configurable: true }); const o = {}; for (const k of ["i", "j"]) o[k] = 1; const l = { [K[9]]: 2 }; if (i === 2100) delete Object.prototype.j; return [o, l, out.hit]; });
  run("defines", i => { const k = K[(i >> 9) % 3]; return [{ [k]: 1, b: 2 }, { b: 2, [k]: 1 }, { [k]: 1, [k]: 2 }, { [F[0]]: 1 }]; }); }
{ const m = new Map(), s = new Set(), D = new Float64Array([1, 2, 3, 64, -0, 2 ** 31, -1]); for (let k = 0; k < 7; k++) m.set(D[k], k), s.add(D[k]); for (let k = 100; k < 140; k++) m.set(k * 64, k), s.add(k * 64);
  run("whole doubles", i => [1, 2, 3, 64, 0, -1, 4, 6400, 8896, 8960, 128].map(k => [m.get(k | 0), s.has(k | 0)])); run("their keys", i => [[...m.keys()].slice(0, 7), m.get(2 ** 31), m.get(D[1]), s.has(D[5]), s.has(-0)]);
  run("deleted in chain", i => { if (i === 1000) m.delete(7040); if (i === 1500) for (let k = 100; k < 139; k++) m.delete(k * 64); if (i === 2000) m.set(7040, "b"); return [m.get(7040), m.get(8896), m.get(6400), m.has(7104), m.size]; });
  const o = [{}, [], () => 1, Symbol("s"), new Date(0)], w = new Map(o.map((x, k) => [x, k])); w.set("a", 9); w.set("bb", 8); run("words", i => [o.map(x => w.get(x)), w.get({}), w.has(o), w.get("a"), w.get("bb"), w.get("c"), w.get(fresh("bb")), w.has(i < 2000 ? o[0] : null), w.get(i < 2000 ? "a" : 1)]);
  const t = new Map(); for (let k = 0; k < 9; k++) t.set(fresh("key" + k), k); run("stored fresh", i => [t.get("key3"), t.has("key8"), t.has("key9")]);
  run("grows", i => { const g = i < 1500 ? m : new Map([[1, "small"]]); return [g.get(1), g.has(2)]; }); run("groupBy", i => [...Map.groupBy([1, 2, 3], v => D[v & 1]).keys()]); run("set methods", i => [[...new Set([D[0], 5]).union(new Set([1, D[1]]))], new Set([D[0]]).isSubsetOf(new Set([1]))]); }
run("appends", i => { const a = []; for (let k = 0; k < 3; k++) a[k] = k; a[1] = 9; a[a.length] = 5; a[i < 2000 ? 4 : 6] = 7; return [a, a.length]; });
run("appends frozen", i => { const a = []; if (i > 2000) Object.freeze(a); a[a.length] = 1; return a; }); run("appends rows", i => { const g = []; for (let a = 0; a < 2; a++) { g[a] = i < 2000 ? [] : [7, 7, 7]; for (let b = 0; b < 2; b++) g[a][b] = b; } return g; });
run("switch", i => ["a", "bb", fresh("bb"), "zz", 1, null, ""].map(v => { switch (v) { case "a": return 1; case "bb": return 2; case "c": return 3; case "d": return 4; case "e": return 5; default: return 0; } }));
run("is array", i => [[], {}, "s", 1, null, undefined, new Proxy([], {}), new Proxy({}, {}), new Uint8Array(1)].map(v => Array.isArray(v)));
console.log(out.join("\n"));
