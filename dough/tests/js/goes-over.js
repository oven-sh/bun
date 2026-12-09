// Loops and patterns over maps, sets, texts and typed arrays, for which no iterator is made.
const show = v => (Object.is(v, -0) ? "-0" : typeof v === "bigint" ? v + "n" : String(v));
const fresh = f => new Function("show", `return ${f}`)(show);
function report(said) {
  let all = 0;
  for (const c of said.join()) all = (all * 31 + c.charCodeAt(0)) % 1000000007;
  console.log(all, said.slice(-14).join(" | "));
}
function attempt(f, ...given) { try { return f(...given); } catch (e) { return e instanceof TypeError ? "TypeError" : String(e); } }

const loops = [
  function direct(c, f) { let s = "", n = 0; for (const v of c) { s += show(v) + ","; if (f(c, v, n++) || n > 40) break; } return s; },
  function pairs(c, f) { let s = "", n = 0; for (const [k, v] of c.entries()) { s += show(k) + "=" + show(v) + ","; if (f(c, k, n++) || n > 40) return s + "!"; } return s; },
  function keys(c, f) { let s = "", n = 0; for (const k of c.keys()) { s += show(k) + ","; if (f(c, k, n++) || n > 40) throw s; } return s; },
  function values(c, f) { let s = "", n = 0; for (const v of c.values()) { if (f(c, v, n++)) continue; s += show(v) + ","; if (n > 40) break; } return s; },
  function whole(c, f) { const all = []; for (const e of c.entries()) { all.push(e); if (f(c, e[0], all.length) || all.length > 40) break; } return all.join(";"); },
  function twice(c, f) { let s = "", n = 0; a: for (const x of c.keys()) for (const y of c.values()) { s += show(x) + show(y); if (f(c, x, n++)) continue a; if (n > 60) break a; } return s; },
  function kept(c, f) { const it = c.keys(); let s = ""; for (const k of it) { s += show(k); if (f(c, k, 0) || s.length > 0) break; } for (const k of it) if ((s += show(k)).length > 60) break; return s; },
  function round(c, f) { const it = c.values(); let s = ""; for (let i = 0; i < 3; i++) for (const v of it) { s += show(v); f(c, v, i); break; } return s; },
  function caught(c, f) { let s = ""; try { for (const k of c.keys()) { s += show(k); if (f(c, k, s.length) || s.length > 60) null.x; } } catch { s += "?"; } finally { s += "."; } return s; },
  function slowly(c, f) { function* g() { let n = 0; for (const v of c.values()) { yield v; if (n++ > 40) return; } } let s = ""; for (const v of g()) (s += show(v)), f(c, v, s.length); return s; },
];
const put = (c, k) => void (c.add ? c.add(k) : c.set ? c.set(k, k + "'") : c.push?.(k));
const meddlers = [
  () => false,
  (c, v, n) => n === 1,
  (c, v, n) => void (n < 3 && put(c, 100 + n)),
  (c, v, n) => void (c.delete ? c.delete(n + 1) : c.pop?.()),
  (c, v, n) => void (n === 1 && (c.clear ? c.clear() : c.pop && (c.length = 0))),
  (c, v, n) => void (n === 1 && c.clear && (c.clear(), put(c, 7), put(c, 8))),
  (c, v, n) => { if (n === 2 && c.delete) { for (let i = 0; i < 4; i++) c.delete(i); for (let i = 50; i < 70; i++) put(c, i); } },
  (c, v, n) => void (n === 0 && !c.delete && (c.pop ? delete c[2] : (c[2] = 77))),
  (c, v, n) => void (n === 1 && c.pop && (c[1000000] = 1, c.length = 9)),
  (c, v, n) => void (n === 1 && c.buffer && (c.buffer.resizable ? c.buffer.resize(c.BYTES_PER_ELEMENT * 3) : c.buffer.transfer())),
];
const upTo = n => Array.from({ length: n }, (_, i) => i);
class Heir extends Map {}
const makers = [
  n => new Map(upTo(n).map(i => [i, i * 2])),
  n => new Set(upTo(n)),
  n => upTo(n),
  n => upTo(n).map(i => i + 0.5),
  n => Int16Array.from(upTo(n), i => i * 9000),
  n => Uint32Array.from(upTo(n), i => -i),
  n => Float64Array.from(upTo(n), i => i / 4),
];
const strangers = [
  n => new Heir([[1, 2], [3, 4]]),
  n => Object.assign(new Set([1, 2]), { *[Symbol.iterator]() { yield "own"; }, *keys() { yield "k"; } }),
  n => { const m = new Map(upTo(n).map(i => [i, i])); m.delete(0); m.delete(1); m.delete(3); return m; },
  n => [1, , 3],
  n => new Uint8Array(new ArrayBuffer(6, { maxByteLength: 9 })),
  n => new Int32Array(upTo(9)).subarray(2, 5),
  n => new BigInt64Array(2),
  n => new Set(),
  n => new Map(),
  n => new Float32Array(0),
  n => ({ keys: Map.prototype.keys, values: Set.prototype.values, entries: Array.prototype.entries, length: 2, 0: "a", [Symbol.iterator]: Array.prototype.values }),
  n => Object.assign(new Map([[1, 2]]), { keys: Set.prototype.keys }),
];
for (const make of makers) {
  const said = [], mine = loops.map(fresh);
  for (let n = 0; n < 260; n++) {
    const late = n > 180;
    for (const f of mine) said.push(attempt(f, late && n % 3 === 0 ? (n & 1 ? strangers[(n / 3) % 12 | 0] : makers[n % 7])(6) : make(n % 8), meddlers[late ? n % 10 : 0]));
  }
  report(said);
}

function units(s) { let t = ""; for (const c of s) t = c + "|" + t; return t; }
function counted(s) { let n = 0; for (const c of s) { if (c === "a") n += 10; else if (c < "c") n += 3; else if (c === "!") break; n += c.length + c.charCodeAt(0); } return n; }
{
  const odd = ["", "é", "日本語", "a😀b", "\ud800", "\udc00\ud800x", "😀", "ab!cd", "x".repeat(20) + "😀", "0123456789abcdefghij".slice(3, 18), new String("ab"), ["a", "b"], 5];
  for (const usual of ["abcde", "аб中"]) {
    const [f, g, said] = [fresh(units), fresh(counted), []];
    for (let n = 0; n < 300; n++) said.push(attempt(f, n > 200 ? odd[n % 13] : usual + n), attempt(g, n > 220 ? odd[(n * 3) % 13] : usual));
    report(said);
  }
}

const firsts = [
  c => show(c.keys().next().value),
  c => { const r = c.values().next(); return show(r.value) + r.done; },
  c => { const it = c.keys(); return show(it.next().value) + show(it.next().value); },
  c => { const it = c.keys(), o = { it }; return show(it.next().value) + show(o.it.next().value); },
  c => { const it = c.values(), f = () => it.next().value; return show(it.next().value) + show(f()); },
  c => { const it = c.keys(); c.delete(0); c.delete(1); return show(it.next().value); },
  c => show(c[Symbol.iterator]().next().value) + show(c.entries().next().value),
  c => { const [a] = c; return show(a); },
  c => { const [a, b, d = "d"] = c; return show(a) + show(b) + show(d); },
  c => { const [, a, ...rest] = c.keys(); return show(a) + rest; },
  c => { const [[k, v] = []] = c.entries(); return show(k) + show(v); },
  c => { const [a, u = (c.clear(), put(c, 9), "u"), b] = c.values(); return show(a) + show(u) + show(b); },
  c => { let a, o = { set x(v) { c.delete(1); } }; [o.x, a] = c.keys(); return show(a); },
  c => { while (c.size > 2) c.delete(c.keys().next().value); return [...c.keys()].join(); },
  c => Object.prototype.toString.call(c.keys()) + typeof c.values().next + ("return" in c.entries()),
];
for (const make of [n => new Map(upTo(n).map(i => [i, i === 1 && n === 5 ? undefined : i * 2])), n => new Set(upTo(n))]) {
  const said = [], mine = firsts.map(f => new Function("show", "put", `return ${f}`)(show, put));
  for (let n = 0; n < 260; n++) for (const f of mine) said.push(attempt(f, n > 220 && n & 1 ? strangers[[0, 1, 2, 7, 8, 11][n % 6]](6) : make(n > 180 ? n % 7 : 4)));
  report(said);
}

const iterators = [new Map().keys(), new Set().keys(), [].keys(), ""[Symbol.iterator]()].map(Object.getPrototypeOf);
const above = Object.getPrototypeOf(iterators[0]), typed = Object.getPrototypeOf(Int8Array.prototype);
const changes = [
  ...iterators.map(p => [p, "return", function () { log.push("closed"); return {}; }]),
  ...iterators.map(p => [p, "next", () => ({ done: true })]),
  ...[Map.prototype, Set.prototype, String.prototype, typed, Int8Array.prototype, above, ...iterators].map(p => [p, Symbol.iterator, function* () { yield [4, 2]; }]),
  [above, "return", function () { log.push("above"); return {}; }],
  [Object.prototype, "return", function () { log.push("top"); return {}; }],
];
let log = [];
for (let i = 0; i < changes.length; i++) {
  const p = changes[i][0], key = changes[i][1], was = Object.getOwnPropertyDescriptor(p, key);
  const change = () => void Object.defineProperty(p, key, { value: changes[i][2], configurable: true, writable: true });
  const things = [new Map([[1, 2], [3, 4]]), new Set([1, 2]), "xyz", new Int8Array(3), [5, 6]];
  let said = "";
  for (let k = 0; k < things.length; k++) {
    const f = fresh(function (c, g) { let s = ""; for (const v of c) { g(); s += v; if (s.length > 1) break; } if (c.keys) { for (const v of c.keys()) { s += v; break; } const [a] = c.values(); s += a + "/" + c.keys().next().value; } return s; });
    for (let n = 0; n < 200; n++) f(things[k], () => {});
    log = [];
    said += attempt(f, things[k], change) + attempt(f, things[k], () => {}) + log.join("") + " ";
    if (was) Object.defineProperty(p, key, was);
    else delete p[key];
  }
  console.log(said);
}
