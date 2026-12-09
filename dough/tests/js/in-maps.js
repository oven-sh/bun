// Places of keys in maps and sets are looked up once. Integer keys of objects, short queues, keys that are only read.
const show = v => (Object.is(v, -0) ? "-0" : typeof v === "bigint" ? v + "n" : typeof v === "symbol" ? "@" : String(v));
const fresh = f => new Function("show", `return ${f}`)(show);
function report(said) {
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-12).join(" | "));
}
function attempt(f, ...given) { try { return f(...given); } catch (e) { return e instanceof TypeError ? "TypeError" : String(e); } }

const uses = [
  (m, k) => { if (!m.has(k)) m.set(k, 1); return show(m.get(k)) + m.size; },
  (m, k) => { m.set(k, (m.get(k) ?? 0) + 1); return show(m.get(k)); },
  (m, k, n, f) => { const a = m.get(k); f(m, k); return show(a) + show(m.get(k)) + m.has(k) + m.size; },
  (m, k, n) => { const a = m.has(k); n.delete(k); return a + show(m.get(k)) + m.has(k) + m.size + n.size; },
  (m, k, n) => { m.set(k, "a"); n.set(k, "b"); return show(m.get(k)) + show(n.get(k)); },
  (m, k, n, f, j) => { m.set(k, 1); m.set(j, 2); return show(m.get(k)) + show(m.get(j)) + m.size; },
  (m, k, n, f, j) => { let s = ""; for (let i = 0; i < 4; i++) { s += show(m.get(k)) + m.size; if (i === 1) n.set(j, i); if (i === 2) n.delete(k); } return s; },
  (m, k, n, f) => { let s = ""; for (let i = 0; i < 4; i++) { s += m.has(k); if (i === 1) f(m, k); } return s; },
  (m, k) => { m.set(k, undefined); return show(m.get(k)) + m.has(k) + m.delete(k) + m.has(k) + m.delete(k); },
  (m, k) => { m.set(k); m.delete(k, 1); m.set(k, 1, 2); return show(m.get(k, 3)) + m.has() + show(m.get()); },
  (m, k) => show(m.set(k, 5).set(k, 6).get(k)) + [...m.keys()].map(show).slice(-2),
];
const usesOfSets = [
  (s, k) => { if (s.has(k)) return "had"; s.add(k); return s.has(k) + "" + s.size; },
  (s, k, t) => { s.add(k); t.delete(k); return s.has(k) + "" + s.size + t.has(k); },
  (s, k, t, f) => { const a = s.size; s.add(k).add(k); f(s, k); return a + "" + s.size + s.has(k) + [...s].length + [...s.entries()].length; },
  (s, k, t) => [0, ...s, ...t.values(), k].map(show).join("") + [...s.entries()].join(";").length,
];
const things = [{}, [], () => {}, Symbol("s")], long = "k".repeat(40);
const odd = [0, -0, 1, -1, 1.0, 1.5, NaN, 2 ** 31, -(2 ** 31), 2 ** 32 + 1, "1", "", "a", "a" + "b".repeat(1), long, long.slice(1) + "k", "é中", 1n, 2n ** 70n, null, undefined, true, false, ...things];
const meddlers = [() => {}, (c, k) => c.delete(k), c => c.clear(), (c, k) => (c.clear(), c.add ? c.add(k) : c.set(k, "new")), c => { for (let i = 100; i < 140; i++) c.add ? c.add(i) : c.set(i, i); for (let i = 100; i < 139; i++) c.delete(i); }];
for (const key of [n => n & 15, n => "k" + (n & 15), n => things[n & 3], n => (n & 7) + 0.5, n => (n * 65536) | 0]) {
  const said = [], [mine, others] = [uses.map(fresh), usesOfSets.map(fresh)];
  let m, o, s, t;
  for (let n = 0; n < 330; n++) {
    const late = n > 200, [k, j] = late && n % 3 ? [odd[n % 27], odd[(n * 5) % 27]] : [key(n), key(n + 1)];
    if (n % 40 === 0) (m = new Map()), (o = new Map()), (s = new Set()), (t = new Set());
    for (const f of mine) said.push(attempt(f, late && n % 31 === 0 ? s : m, k, late && n & 1 ? m : o, meddlers[late ? n % 5 : 0], late && n % 4 === 0 ? k : j));
    for (const f of others) said.push(attempt(f, late && n % 37 === 0 ? m : s, k, late && n & 1 ? s : t, meddlers[late ? n % 5 : 0]));
  }
  report(said);
}

const fill = (o, from, n, v) => { "use strict"; for (let k = from; k < from + n; k++) o[k] = v + k; return JSON.stringify(o) + Object.keys(o); };
const count = (o, list) => { for (const x of list) o[x] = (o[x] || 0) + 1; return JSON.stringify(o); };
const made = n => { const o = {}; for (let k = 0; k < n; k++) o[k] = k; o.last = n; return JSON.stringify(o); };
{
  const [f, g, h, said, log] = [fresh(fill), fresh(count), fresh(made), [], []];
  const strange = [
    () => Object.freeze({ 0: 1 }), () => Object.preventExtensions({ 1: 1 }), () => Object.seal({ 0: 1, 1: 2 }), () => ({ set 1(v) { log.push(v); } }),
    () => Object.create({ set 2(v) { log.push(v); } }), () => Object.create(Object.freeze({ 1: "ro" })), () => Object.defineProperty({}, 1, { value: 0, enumerable: true }),
    () => Object.create(null), () => [], () => new Proxy({}, {}), () => new Uint8Array(2), () => (function () { return arguments; })(1), () => new String("ab"), () => null, () => Object.create([1, 2]),
  ];
  for (let n = 0; n < 400; n++) {
    const late = n > 250;
    if (n === 380) Object.defineProperty(Object.prototype, 3, { set(v) { log.push("top" + v); }, configurable: true });
    said[said.length] = attempt(f, late && n & 1 ? strange[n % 15]() : {}, late ? [0, -2, 5, 2 ** 31 - 2, 0.5, 1000][n % 6] : 0, late ? n % 12 : 5, n) + attempt(g, late && n & 1 ? strange[n % 15]() : {}, late ? [n, 1, "x", 1, -1, 70, 70] : [1, 2, 1, 40, 40]) + h(late ? n % 20 : 5);
  }
  delete Object.prototype[3];
  report(said);
  console.log(log.length, log.slice(-3).join());
}

const queue = (q, a, b) => { q.push(a); const x = q.shift(); q.push(b, a); return show(x) + show(q.shift()) + show(q.shift()) + show(q.shift()) + q.length; };
const names = (o, f) => { let s = ""; for (const k of Object.keys(o)) { s += k; f(o, k); } return s + Object.keys(o).length; };
const kept = o => { const all = Object.keys(o); for (const k of all) all[0] += k; all.push(all.length); return all.join() + Object.keys(o); };
{
  const [f, g, h, said] = [fresh(queue), fresh(names), fresh(kept), []];
  const lists = [() => [], () => [1], () => [, 1], () => [1, , 2], () => [0.5, 1.5], () => Object.freeze([1]), () => Object.seal([1, 2]), () => Array(200).fill(7), () => ({ length: 0, push: [].push, shift: [].shift })];
  const objects = [() => ({ a: 1, b: 2 }), () => ({ 2: 1, 1: 2, z: 3 }), () => Object.defineProperty({ a: 1 }, "h", { value: 1 }), () => ({ [Symbol()]: 1, get g() { return 1; } }), () => [1, 2], () => "ab", () => new Proxy({ p: 1 }, {}), () => null, () => { const o = { a: 1, b: 2, c: 3 }; delete o.b; return o; }, () => Object.create({ up: 1 })];
  for (let n = 0; n < 400; n++) {
    const late = n > 250;
    said.push(attempt(f, late ? lists[n % 9]() : [], late && n & 1 ? undefined : n, {}), attempt(g, late ? objects[n % 10]() : { a: 1, b: n, c: 3 }, late ? (o, k) => (n & 1 ? delete o.b : (o[k + "'"] = 1)) : () => {}), attempt(h, late ? objects[n % 10]() : { a: 1, b: n, c: 3 }));
  }
  report(said);
}
const weakly = [
  (m, k, v) => show(m.get(k)) + m.has(k) + (m.set(k, v) === m) + show(m.get(k)) + m.has(k) + m.delete(k) + show(m.get(k)) + m.has(k),
  (m, k, v) => { let s = ""; for (let i = 0; i < 4; i++) { s += show(m.get(k)) + m.has(k); if (i === 1) m.set(k, v); if (i === 2) m.delete(k); } return s; },
  (m, k, v, f) => { let s = ""; for (let i = 0; i < 4; i++) { s += show(m.get(k)); f(m, k, i); } return s; },
  (m, k, v) => { let s = ""; for (let i = 0; i < 3; i++) { s += show(m.get(k)); WeakMap.prototype.set.call(m, k, i, v); } return s + m.getOrInsert(k, 1) + m.has(k); },
  (m, k, v, f, set) => { let s = ""; for (let i = 0; i < 4; i++) { s += set.has(k); if (i & 1) set.delete(k); else set.add(k); s += set.has(k); } return s; },
  (m, k, v, f, set, many) => { let s = 0; for (let i = 0; i < 40; i++) { if (m.has(many[i])) s += m.get(many[i]); else m.set(many[i], i); s += m.get(many[0]); } return s; },
  (m, k, v) => { let s = ""; for (let i = 0; i < v; i++) s += show(m.get(k)); return s; },
];
{
  const [fs, said, many, kept] = [weakly.map(fresh), [], Array.from({ length: 40 }, () => ({})), new WeakMap()];
  const keys = [() => ({}), () => many[3], () => Symbol(), () => Symbol.for("x"), () => 1, () => "a", () => [], () => show, () => undefined, () => kept];
  for (let n = 0; n < 330; n++) {
    const late = n > 200, m = late && n % 7 === 0 ? [new Map(), new WeakSet(), null, { get: () => 5, has: () => 6 }][n & 3] : n & 1 ? kept : new WeakMap();
    for (const f of fs) said.push(attempt(f, m, late ? keys[n % 10]() : keys[n & 1](), n % 3, late ? (m, k, i) => m.set(k, i) : () => {}, late && n % 11 === 0 ? new Set() : new WeakSet(), many));
  }
  report(said);
}
{
  const tables = [() => ({ 0: "a", 1: "b", 2: "c" }), () => ({ A: 0, 0: "A", B: 1, 1: "B", C: 2, 2: "C" }), () => ({ 200: "ok", 2: "two", 1023: "last", 1024: "beyond" }),
    () => Object.freeze({ 0: 1, 1: 2 }), () => ({ get 1() { return "got"; }, 0: 0, 2: 2 }), () => Object.create({ 1: "above" }, { 0: { value: "fixed" }, 2: { value: 2, writable: true } })];
  const changes = [o => delete o[1], o => Object.defineProperty(o, 2, { get: () => "now" }), o => Object.freeze(o), o => Object.setPrototypeOf(o, { 3: "up", 1: "up" }),
    o => (o[3] = "more"), o => Object.defineProperty(o, 0, { writable: false }), o => { for (let i = 4; i < 40; i++) o[i] = i; }, o => { delete o[0]; delete o[1]; delete o[2]; o[1] = "again"; }];
  const said = [];
  for (const table of tables) for (const change of changes) {
    const [o, twin] = [table(), table()];
    const f = new Function("o", "return (i, v) => { const was = o[i] + '' + o.A + o[o.B] + (i in o); if (v) o[i] = v; return was + o[i]; }")(o);
    for (let n = 0; n < 240; n++) {
      if (n === 200) said.push(attempt(() => String(change(o))));
      const it = f(n < 190 ? n % 3 : [0, 1, 2, 3, 200, 1023, 1024, -1, 39][n % 9], n > 180 && n & 1 ? n : 0);
      if (n > 170) said.push(it);
    }
    said.push(Object.keys(o).join(), JSON.stringify(o), JSON.stringify({ ...twin }));
  }
  report(said);
}
const parts = [
  (s, i) => s.slice(i, i + 1), (s, i) => s.substring(i, i + 1), (s, i) => s.substr(i, 1), s => s.slice(-1), s => s.substr(-1), s => s.substring(-1), s => s.slice(0, 1), s => s.slice(2, 3),
  s => s.slice(-2, -1), s => s.slice(-1, 0), s => s.substr(-2, 1), (s, i) => s.slice(i, (i + 1) | 0), (s, i) => s.slice(i & 3, (i & 3) + 1) === "b", (s, i) => s.slice(i, i + 1).length,
  (s, i, v) => [Number.isNaN(v), Number.isFinite(v), Number.isInteger(v), Number.isSafeInteger(v)].join(), (s, i, v) => Number.isSafeInteger(i * 2 ** 40 * 8192) + "" + Number.isSafeInteger(i / 2),
  (s, i, v, q) => { let t = ""; while (q.length) t += show(q.shift()) + (0 in q) + q.length; return t + show(q.shift()); }, (s, i, v, q) => { q.shift(); return q.length + show(q[0]); },
  (s, i, v) => { const o = {}; for (let k = 0; k < 12; k++) o[(k * i) & 15] = v; o[i] = s; return Object.keys(o).join() + show(o[i]); },
];
{
  const [fs, said, texts] = [parts.map(fresh), [], ["abcd", "", "b", "\u4e2db\u00e9", "ab".repeat(30) + "\ud83d\ude00", "xy"]];
  const values = [1, "1", 1.5, NaN, -0, Infinity, -Infinity, 2 ** 53, 2 ** 53 - 1, 1 - 2 ** 53, null, undefined, {}, 1n, true, 1e300, 5e-324, new Number(1), Symbol.iterator];
  const lists = [() => [1, 2], () => [], () => [1], () => [1, 2, 3, 4], () => [, 1], () => [1, ,], () => [0.5, 1.5], () => Object.freeze([1, 2]), () => Object.preventExtensions([, 1]), () => Array(70).fill(3)];
  for (let n = 0; n < 420; n++) {
    const late = n > 220;
    for (const f of fs) said.push(attempt(f, late ? texts[n % 6] : "abcd", late ? [0, 1, 3, 4, -1, -2, 2 ** 31 - 1, 60, -9][n % 9] : n & 3, values[n % 19], lists[late ? n % 10 : n & 3]()));
  }
  report(said);
}
{
  const uses = [(o, k) => o[k], (o, k) => k in o, (o, k) => Object.hasOwn(o, k), (o, k) => o.hasOwnProperty(k), (o, k, v) => ((o[k] = v), o[k]), (o, k) => (o[k] = (o[k] || 0) + 1),
    (o, k, v) => { "use strict"; o[k] = v; return o[k]; }, (o, k, v) => { const was = o.n5; o[k] = v; return show(was) + show(o.n5); }, (o, k) => { let s = ""; for (let i = 0; i < 3; i++) { s += show(o[k]); if (i === 0) delete o[k]; if (i === 1) o[k] = i; } return s; },
    (o, k, v) => { const was = o[1]; o[k] = v; return show(was) + show(o[1]) + show(o["1"]) + JSON.stringify({ ...o }).length; }];
  const of = (n, key, o = {}) => { for (let i = 0; i < n; i++) o[key(i)] = i; return o; }, name = i => Object.keys({ ["n" + i]: 1 })[0];
  const sorts = [[600, name], [200, i => "/" + name(i)], [60, i => i * 7919 + 1e6], [3, i => i], [40, i => i], [12, i => (i & 1 ? i * 5000 : name(i))], [5, i => i - 2]];
  const changes = [() => {}, (o, k) => Object.defineProperty(o, k, { get: () => "got", set(v) { log.push(v); }, configurable: true }), (o, k) => Object.defineProperty(o, k, { writable: false }), o => Object.freeze(o), (o, k) => delete o[k],
    (o, k) => (delete o[k], Object.setPrototypeOf(o, { [k]: "up" })), (o, k) => Object.defineProperty(o, k, { enumerable: false }), o => Object.preventExtensions(o), (o, k) => (delete o[k], Object.setPrototypeOf(o, new Proxy({}, { has: () => true, get: () => "trap" })))];
  const [said, log] = [[], []];
  for (const [n, key] of sorts) for (const use of uses) {
    const [f, usual] = [fresh(`/*${n}*/${use}`), of(n, key)];
    for (let r = 0; r < 200; r++) said.push(attempt(f, usual, key((r * 7) % n), r));
    for (const change of changes) {
      const o = of(n, key, n & 8 ? Object.create(null) : {}), k = key(1);
      change(o, k);
      for (const by of [k, key(2), key(n + 3), String(k).split("").join(""), "n5", -1, 1, "toString", 2 ** 31 - 1]) said.push(show(attempt(f, o, by, 7)));
    }
  }
  const fractions = new Map([[0.5, 1], [1.7e12, 2], [NaN, 3], [0, 4], [Infinity, 5], [3e9 + 0.5, 6], [2 ** 31, 7], [1, 8], [-2.5, 9]]), get = fresh((m, k) => show(m.get(k)) + m.has(k));
  for (let r = 0; r < 300; r++) said.push(get(fractions, r < 200 ? [0.5, -2.5, 7.25][r % 3] : [0.5, 1.7e12, NaN, -0, Infinity, 3e9 + 0.5, 2 ** 31, Math.sqrt(1), "0.5", -Infinity, 0 / 0, 1e-320][r % 12]));
  report(said);
  console.log(log.length);
}
class Mine extends Uint8Array {}
console.log(Uint8Array.of(1, 300, -1).join(), Float32Array.from({ length: 2, 0: 0.5 }).join(), Mine.of(1) instanceof Mine, BigInt64Array.of(1n).join(), attempt(() => BigInt64Array.of(1)), Int16Array.from(new Set([1, 2]), x => x * 3).join());
{
  const [seen, places, own] = [new Set(), new Map(), Array.from({ length: 64 }, (_, i) => ({ i }))], has = o => (seen.has(o) ? 1 : 0) + (places.get(o) ?? 0);
  for (const o of [...own, Math]) seen.add(o), places.set(o, 2);
  let n = 0;
  for (let r = 0; r < 300; r++) for (const o of own) n += has(o);
  for (const o of [Math, JSON, Reflect, Object.prototype, Array.prototype, Map]) n += has(o);
  const names = ["a", "b", "c", "d"], kept = [], fill = i => { const o = {}; for (const k of names) o[k] = i; return o; };
  for (let i = 0; i < 40000; i++) kept[i & 4095] = fill(i);
  console.log(n, kept[5].d);
}
