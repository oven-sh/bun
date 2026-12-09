const N = 3000, run = (name, f) => { let was, out = []; for (let i = 0; i < N; i++) { let r; try { r = JSON.stringify(f(i)); } catch (e) { r = String(e); } if (r !== was) out.push(i + "=" + (was = r)); } console.log(name, out.join(" ; ")); };
const late = i => i > 2000; class A extends Array {}
run("rest", i => { const [h, ...t] = [1, 2, 3]; return [h, t]; });
run("rest kinds", i => { const [h, , ...t] = i < 600 ? [1, 2, 3, 4] : i < 900 ? [1] : i < 1200 ? [] : i < 1500 ? [1, 2, , 4] : i < 1800 ? [1.5, 2.5, 3.5] : i < 2100 ? A.of(1, 2, 3) : i < 2400 ? "abcd" : i < 2600 ? new Set([1, 2, 3]) : i < 2800 ? Array.from({ length: 30 }, (_, k) => k) : null; return [h, t, t instanceof A, 0 in t]; });
run("rest after change", i => { const a = [undefined, 2, 3], [h = (late(i) && (i > 2500 ? (a[5000000] = 1, a.length = 4) : (a.length = 1)), 0), ...t] = a; return [h, t]; });
run("rest inherits", i => { if (i === 2000) Array.prototype[1] = "up"; const [h, ...t] = [1, , 3]; if (i === 2100) delete Array.prototype[1]; return t; });
run("rest is new", i => { const a = [1, 2], [...t] = a; t.push(3); return [a, t, a === t]; });
run("rest parameter", i => (([x, ...y], ...z) => [x, y, z])([i > 2000, 1], 2));
{ const s = new Set([1, 2, 3]); run("spread set", i => { if (i === 1000) s.delete(2); if (i === 1500) s.add("x"); if (i === 1800) s.clear(); if (i === 2000) s[Symbol.iterator] = function* () { yield 9; }; if (i === 2200) delete s[Symbol.iterator]; if (i === 2300) s.add(4); return [[...s], Math.max(...s), [...s].length]; }); }
{ const s = new Set([1]), was = Set.prototype[Symbol.iterator], P = Object.getPrototypeOf(s.values()), next = P.next; run("spread set patched", i => { if (i === 1000) Set.prototype[Symbol.iterator] = function* () { yield 7; }; if (i === 1500) Set.prototype[Symbol.iterator] = was; if (i === 2000) P.next = () => ({ done: true }); if (i === 2500) P.next = next; return [...s]; }); }
class S extends Set {} run("spread kinds", i => [...(i < 1000 ? new Set([1, 2]) : i < 1400 ? new S([3]) : i < 1800 ? [4] : i < 2200 ? new Map([[1, 2]]) : i < 2600 ? "ab" : 5)]);
run("unique", i => [...new Set([1, 1, i > 2000 ? 2 : 1, NaN, NaN, 0, -0])]);
run("length", i => { const a = [1, 2, 3, 4], r = []; a.length = 2; r.push([...a]); a.length = 3; r.push(2 in a, a.length); a.length = 0; r.push(a.length); a.length += 2; a.length -= 1; a.length--; r.push(a.length); return r; });
run("length kinds", i => { const a = i < 1000 ? [1, 2] : i < 1300 ? Object.freeze([1, 2]) : i < 1600 ? [1.5, 2.5] : i < 1900 ? Object.defineProperty([1, 2], 1, { configurable: false }) : i < 2200 ? Object.defineProperty([1, 2], "length", { writable: false }) : [1, 2]; a.length = i < 2200 ? 1 : i < 2400 ? 5000 : i < 2600 ? -1 : i < 2800 ? 4294967295 : 1.5; return a.length; });
run("shrinks", i => { const a = late(i) ? [] : [1, 2]; a.length = a.length - 1; return a; });
const ints = [0, 1, 9, 10, 11, 42, 99, 100, 101, 999, 1000, 12345, 9999999, 10000000, 99999999, 100000000, 2147483647, -1, -10, -99, -100, -2147483648];
console.log(ints.map(x => [x].join() + "|" + [x, x].join() + "|" + [x, "a", x].join("") + "|" + JSON.stringify([x, { x }]) + "|" + ["p".repeat(40), x].join("-") + "|" + [x, "中", x].join()).join(" "), ints.join(), ints.join(""), new Int32Array(ints).join());
const util = require("util"); let h = 0;
for (let n = 0; n < 40; n++) for (let at = 0; at <= n; at++) for (const o of ["", "'", '"', "`", "\\", "\n", "\0", "\x1f", " ", "~", "\x7f", "\x80", "\x9f", "\xa0", "\xff", "中", "\ud800"]) { const t = util.inspect("a".repeat(at) + o + "b".repeat(n - at)); for (let i = 0; i < t.length; i++) h = (Math.imul(h, 31) + t.charCodeAt(i)) | 0; } console.log(h);
const names = e => e.stack.split("\n").slice(1, 9).map(l => l.trim().split(" (")[0].slice(3).replace(/^\/.*/, "")).join(" < ");
function Old(f) { this.v = f(); } class New { constructor(f) { this.v = f(); } m(f) { const v = f(); return v; } static s(f) { const v = f(); return v; } get g() { return names(new Error()); } } function plain(f) { const v = f(); return v; } function tail(f) { "use strict"; return f(); }
const at = () => names(new Error()), bound = plain.bind(null);
run("frames", i => [plain(() => plain(at)), new Old(() => plain(at)).v, plain(() => new Old(at).v), new New(() => new Old(at).v).v, new New(at).m(() => New.s(at)), plain(() => tail(at)), plain(() => [1].map(at)[0]), plain(() => bound(at)), plain(() => plain.call(null, at)), plain(() => Reflect.apply(plain, null, [at])), plain(() => Reflect.construct(Old, [at]).v), plain(() => new New(at).g), plain(() => JSON.stringify({ toJSON: at })), plain(() => Old.call({}, at))]);
run("captured", i => { const o = {}; plain(function skip() { plain(() => Error.captureStackTrace(o, late(i) ? skip : undefined)); }); return names(o); });
run("limit", i => { if (i === 1000) Error.stackTraceLimit = 2; if (i === 2000) Error.stackTraceLimit = 0; if (i === 2500) Error.stackTraceLimit = 10; return plain(() => new Old(() => plain(() => String(new Error().stack).split("\n").length)).v); });
{ const K = o => Reflect.ownKeys(o).join(), mk = i => { const f = function t(a, b) { return i; }.bind(null, 1); f.x = i; f.y = "y"; return f; };
  run("bound", i => { const f = mk(1), g = mk(2); Object.create(f); Object.setPrototypeOf(g, { w: 1 }); return [K(f), K(g)]; }); }
{ const { jscDescribe, serialize, deserialize } = require("bun:jsc"), w = t => /8Bit:\((\d)\)/.exec(jscDescribe(t))[1], h = t => Buffer.from(t, "utf16le").toString("utf16le");
  console.log(["abcdefgh", "\xe9\xe0abcdefgh", 'a"b\\c\n', "\u4e2dab", "abcdefgh".repeat(40)].map(t => w(h(t)) + w(JSON.stringify(h(t))) + w(JSON.stringify({ a: h(t) })) + w(JSON.stringify([h(t), h(t)]))).join());
  for (const v of ["", "x".repeat(70000), "\u4e2d".repeat(9), { a: [1, 2n, new Map([[1, "\ud800"]])] }]) { const s = serialize(v); console.log(s instanceof SharedArrayBuffer, s.byteLength, s.growable, Bun.deepEquals(deserialize(s), v)); } }
{ const thenable = { get then() { console.log("then", names(new Error())); } };
  async function later(w, f) { await w; if (f) return thenable; try { await w; return thenable; } finally { f = 1; } }
  later(1, 1).then(() => later(1, 0)).then(async () => { await 0; return thenable; }); }
