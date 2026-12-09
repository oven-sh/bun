// What has gone wrong in plaits, and what makes them give up. Each function is run until it is hot, and is then surprised.
let sum = 0;
const mix = v => { for (const c of String(v)) sum = (sum * 31 + c.charCodeAt(0)) | 0; };
const show = name => { console.log(name, sum); sum = 0; };
const often = (f, ...odd) => { for (let i = 0; i < 12000; i++) mix(f(i)); for (const v of odd) { try { mix(f(v)); } catch (e) { mix(e.name); } } for (let i = 0; i < 50; i++) mix(f(i)); };
const ODD = [-0, 0.5, NaN, 2 ** 31, -(2 ** 31), 2 ** 53, "7", "", null, undefined, true, 3n, {}, [], [1], () => 1, Symbol.iterator];

const list = [10, 20, 30], bytes = new Uint8Array([1, 2, 3, 4]);
often(i => { const yes = i >= 0; return [list[yes >>> 0], yes | 0, yes + 0, yes * 1, yes - 0, +yes, Math.floor(yes), Math.max(yes, 0), bytes[yes >> 0], typeof (yes >>> 0)].join(); }, ...ODD);
show("booleans as numbers");

often(i => [i + 1, i - 1, i * 65536, i * i * i, -i, i / 4, i % 7, (i * 0x10001) | 0, i >>> 0, (i - 5) >>> 0, 1 / (i * -1), i ** 2].join(), ...ODD);
show("arithmetic");

often(i => { let s = 2147483000; for (let k = 0; k < 5; k++) s += i; let h = 1; for (let k = 0; k < 5; k++) h = (h * 31 + i) | 0; return s + " " + h; }, ...ODD);
show("loops that overflow");

class P { constructor(x) { this.x = x; this.y = 1; } get both() { return this.x + this.y; } m() { return this.x; } }
class Q extends P { m() { return super.m() + 1; } }
often(i => { const p = new P(i), q = new Q(i); p.y = i; return p.both + q.m() + (q instanceof P) + (p instanceof Q); }, ...ODD);
show("objects that are not made");
let kept = null;
often(i => { const p = { a: i, b: { c: i } }; if (typeof i !== "number") kept = p; p.b.c++; return p.a + p.b.c + (kept === p); }, ...ODD);
show("objects that get away");

const many = Array.from({ length: 40 }, (_, k) => ({ kind: k, ["p" + k]: k, at: k }));
many.push({ at: 1, kind: 99 }, Object.create({ kind: 7 }), { get kind() { return 8; } }, new Proxy({}, { get: () => 9 }), Object.freeze({ kind: 3 }));
often(i => { const o = many[i % 40]; o.kind = o.kind + 1; return o.kind + o.kind; });
for (let n = 0; n < 3; n++) often(i => { const o = many[i % many.length]; try { o.kind = i; } catch { mix(0); } return o.kind; });
often(i => { const o = many[i % 42]; let s = 0; for (let k = 0; k < 3; k++) s += o.kind; return s; });
show("many shapes");
const visit = (all, f) => all.forEach((v, k) => f(v, k));
for (let i = 0; i < 300; i++) { const all = [1, 2, 3, 4]; let n = 0; visit(all, () => void (n++, all.pop())); mix(n); }
often(i => { const all = [1, 2, 3, 4]; let n = 0; visit(all, () => void (n++, all.pop())); return n * 8 + all.length; });
often(i => { const all = [i, , 3]; let n = 0; visit(all, () => n++); return n + all.map(v => v + 1).length + all.filter(v => true).length; });
show("shrinking while visited");

const WIDE = "a\u4e2db\u00e9c", PART = ("x".repeat(200) + "y\u4e2d".repeat(100)).slice(150), ROPE = () => "ab".repeat(20) + "cd".repeat(20);
for (const s of ["plain", WIDE, PART, "z".repeat(300).slice(10)]) often(i => [s.charCodeAt(i % 7), s.charAt(i % 7), s[i % 7], s.charCodeAt(-i % 3), s[-i % 3]].join(), ...ODD);
often(i => { const s = i & 1 ? WIDE : ROPE(); let n = 0; for (let k = 0; k <= 6; k++) { const c = s.charCodeAt(k); n += c === 97 ? 1 : c < 128 ? 2 : c >= 128 ? 3 : 4; } return n; });
show("units of strings");

const mixed = [{ type: 1 }, { a: 0, type: 2 }, "text", 7, true, [1], () => 1, { get type() { return "got"; } }, Object.create({ type: "above" }), new Proxy({}, { get: () => "proxy" }), Symbol.iterator, 5n];
for (let n = 4; n <= mixed.length; n += 4) often(i => typeof mixed[i % n].type + Array.isArray(mixed[i % n]));
often(i => { const v = many[i % 42]; return v.nothing === undefined ? v.kind : -1; });
String.prototype.type = "late";
often(i => mixed[i % 6].type);
delete String.prototype.type;
often(i => { try { return [null, undefined, Object.create(null), { type: 3 }, { b: 1 }, { c: 1 }, { d: 1 }, { e: 1 }, { f: 1 }][i % 9].type; } catch (e) { return e.name; } });
often(i => Array.isArray(i % 500 === 9 ? new Proxy([], {}) : i & 1 ? [i] : { length: 1 }));
show("data among many");

const NAMES = ["a", "b", "toString", "0", "12", "missing", "__proto__", "got", ""], table = { a: 1, b: 2, 0: "zero", 12: "twelve", get got() { return 9; } };
for (let n = 2; n <= NAMES.length; n++) often(i => typeof table[NAMES[i % n]] + typeof table[("_" + NAMES[i % n]).slice(1)]);
often(i => { const o = { 1: i, 2: "two" }; return o[i % 4] + "" + o[-i % 2]; }, ...ODD);
often(i => { const o = {}; for (const k of NAMES.slice(0, 1 + i % 6)) o[k] = i; return Object.keys(o).join() + o.a; });
often(i => { const o = i % 700 === 3 ? Object.freeze({ a: 0 }) : i % 700 === 4 ? { set a(v) { sum++; } } : { a: 0 }; o[NAMES[0]] = i; return o.a; });
const ONE = Symbol("one"), TWO = Symbol("two"), bySymbol = (o, k) => (o[k] = (o[k] | 0) + 1);
often(i => { const o = { [ONE]: i }; return bySymbol(o, i < 9000 || i & 1 ? ONE : TWO) + (o[TWO] | 0); });
often(i => (i & 1 ? "s" : i) + (i % 3 ? i : "t") + (i % 5 ? null : 0.5), ...ODD);
often(i => { const all = [[i], [i, "b"], [i, , 2], [i, 1, 2, {}], [i, 1, 2, 3, 4]][i % 5]; all.push(i); return all.length + all.join(); });
often(i => { let a = i, b; const f = () => a + c + (b ?? 0); try { if (i % 900 === 1) f(); } catch (e) { b = e.name.length; } let c = 2; return f(); });
often(i => { switch (["a", "bb", "ccc", "dd" + "dd".slice(i & 1), "e", "f", i][i % 7]) { case "a": return 1; case "bb": return 2; case "ccc": return 3; case "dddd": return 4; case "e": return 5; case "ddd": return 6; } return 0; });
show("computed names");

class Shape { area() { return 0; } }
const kinds = Array.from({ length: 9 }, (_, k) => class extends Shape { constructor() { super(); this["k" + k] = k; } area() { return k; } });
const areaOf = s => s.area();
for (let n = 1; n <= 9; n += 2) often(i => areaOf(new kinds[i % n]()));
function Other() {}
Other.prototype = Object.create({ area() { return "other"; } });
often(i => { if (i === 6000) Other.prototype.area = () => "changed"; if (i === 9000) kinds[0].prototype.area = () => "new"; return areaOf(new kinds[0]()) + new Other().area(); });
show("more and more kinds");
function flow(s) { while (s.on && s.read() !== null); return s.n; }
function either(s) { while (s.read() !== null || s.never); return s.n; }
for (const f of [flow, either]) often(i => f({ on: i & 7, n: 0, read() { return this.n++ < 5 ? 1 : null; } }));
show("loops without a body");
class Needs { constructor(x) { this.x = x; } }
often(i => Reflect.construct(Needs, [i]).x);
const five = [(a, b, c, d, e) => a + e, (a, b, c, d, e, f) => f ?? b, (a, b, c, d, e, f, g) => [e, f, g].length, a => a, (a, b) => b];
const late = [five[3], Needs];
often(i => {
  five[3] = late[((i + 4500) >> 14) & 1];
  try {
    return five[i % 5](1, 2, 3, 4, 5) + five[i % 3](1, 2, 3, 4, 5, 6, 7, 8) + String(five[i % 3](1, 2)).length;
  } catch (e) {
    return e.message.length;
  }
});
show("unknown callees");
const wide = [2 ** 31 - 1, -(2 ** 31), 0, -1, 1, 46341, -46341, 2 ** 30, 7];
function cut(a, b, c) { const m = a * b + b * c, l = a + b + c + 5; let z = a * c; if (z === 0) z = 1 / z; return [m & 255, m >> 14, l >>> 3, l ^ c, z].join(); }
function notCut(a, b, c) { const m = a + b, n = m, k = a * b, o = k + c; return [m | 0, n, o | 0, k < 0, Object.is(k * 1, -0)].join(); }
function moved(a, b, c) { const m = a + b; let n = m; if (c) n = a - b; try { if (c === 7) throw 0; } catch { return m; } return n & 0xffff; }
function quotient(a, b, c) { const q = a / (b | 1), r = q + c; return (r | 0) + "," + (q | 0); }
for (const f of [cut, notCut, moved, quotient]) {
  often(i => f(i & 15, (i >> 2) & 7, i & 3));
  often(i => f(wide[i % 9], wide[((i / 9) | 0) % 9], wide[((i / 81) | 0) % 9]));
  often(i => f(i, 3, i === 11990 ? "x" : 1), ...ODD);
}
often(i => { const at = i === 11990 ? 2 ** 31 - 1 : i & 1; return [list[at], at + 1, bytes[at], at + 65536].join(); }, -1, -(2 ** 31));
show("what is wanted of a number");
function* counting(n, odd) { let unset = 5, kept = { n }; for (let i = 0; i < n; i++) { const got = yield i + unset; unset = i & 1 ? undefined : got; if (i === odd) kept = null; } return kept.n; }
function* nested(n) { outer: for (let i = 0; i < n; i++) { for (const k of [1, 2, 3]) { if (k === i) continue outer; try { yield k * i; } finally { mix(k); } } yield* counting(2); } }
function* passes(it) { return yield* it; }
function* scoped(n) { for (let i = 0; i < n; i++) { let own = i; yield () => own++; own *= 2; } }
function drain(it, how) {
  let all = "";
  for (let i = 0; i < 9; i++) {
    try {
      const r = i === how ? it.return(7) : i === how - 12 ? it.throw(new RangeError()) : it.next(i);
      all += String(r.value) + r.done;
    } catch (e) {
      all += e.name;
    }
  }
  return all;
}
often(i => drain(counting(i & 7, i === 11990 ? 1 : -1), i % 40) + drain(nested(i & 3), i % 50), ...ODD);
often(i => drain(passes(i % 3 === 0 ? counting(3) : i % 3 === 1 ? [1, i] : { [Symbol.iterator]: () => ({ next: v => ({ value: v, done: v > 2 }) }) }), i % 30));
often(i => [...scoped(3)].map(f => f() + f()).join());
often(i => { const g = (function* () { yield g.next(); })(); try { return g.next(); } catch (e) { return e.name; } });
function* upTo(n) { for (let i = 0; i < n; i++) yield i; }
function shares(n) { const g = upTo(n); let s = ""; for (const x of g) s += x + ":" + g.next().value; return s; }
const generators = Object.getPrototypeOf(upTo).prototype, next = generators.next;
often(i => { if (i % 3000 === 40) generators.next = function (v) { return next.call(this, v); }; if (i % 3000 === 45 + 900 * (i / 3000 | 0)) generators.next = next; return shares(4); });
function* closes(how) { if (how === 1) try { yield 1; } finally { mix("finally"); } if (how === 2) yield* closes(1); if (how === 3) for (const x of closes(1)) yield x; if (how === 4) throw 4; yield 5; yield 6; }
function firstOf(g) { try { for (const x of g) return x + " " + tried(() => g.next().done); } catch (e) { return e; } finally { mix(g.next().done); } }
often(i => firstOf(closes(i < 9000 ? 0 : i % 5)));
often(i => { if (i === 11000) generators.return = function () { mix("own"); return {}; }; return firstOf(closes(i < 9000 ? 0 : i % 5)); });
often(i => { const g = (function* () { for (let k = 0; k < 4; k++) try { mix(yield k); } catch (e) { mix(e); } })(); return [g.next(), g.next(i), g.throw(7), g.next(8), g.next()].map(r => r.value).join(); });
show("generators");
class Walk { constructor(n, odd) { this.n = n; this.odd = odd; } [Symbol.iterator]() { if (this.odd === 3) return 5; if (this.odd === 4) throw 4; return this; } }
Walk.prototype.next = function () { if (this.odd === 5) return 5; if (this.odd === 6) throw 6; return this.n > 0 ? { done: false, value: this.n-- } : { done: true }; };
Walk.prototype.return = function () { mix("closed"); return this.odd === 7 ? 7 : {}; };
class Bag { constructor(a) { this.a = a; } [Symbol.iterator]() { let i = 0; const a = this.a; return { next: () => ({ value: a[i], done: i++ >= a.length }) }; } }
class Late { [Symbol.iterator]() { mix("asked"); return Math.max(this.v) > 0 ? new Walk(2) : { get next() { mix("got"); return () => ({ done: true }); } }; } }
function walk(it, until) { let s = ""; for (const x of it) { if (x === until) break; s += x; } return s; }
function tried(f) { try { return f(); } catch (e) { return e.name ?? e; } }
often(i => tried(() => walk(new Walk(i & 3, i > 11900 ? i % 9 : 0), i % 5)), ...ODD);
often(i => walk(new Bag([i, 2]), 9) + walk(i % 2000 === 1999 ? [1, 2] : new Walk(2), 9), ...ODD);
often(i => walk(Object.assign(new Late(), { v: i < 11000 ? 1 : i & 1 }), 9), ...ODD);
often(i => { if (i === 11000) Walk.prototype.next = () => ({ done: true }); let s = 0; for (const x of new Walk(3)) s += x; return s; });
often(i => { if (i === 11000) Bag.prototype[Symbol.iterator] = function* () { yield 8; }; let s = 0; for (const x of new Bag([1])) s += x; return s; });
const tree = { mark: Symbol("mark"), of(o) { return o[this.mark]; } };
const marked = [{ [tree.mark]: 1 }, { a: 1, [tree.mark]: 2 }, {}, { get [tree.mark]() { return 3; } }, new Proxy({}, { get: () => 4 }), "s", 5];
often(i => { if (i === 11500) tree.mark = "a"; return tree.of(marked[i < 6000 ? 0 : i < 9000 ? i % 3 : i % 7]); }, ...ODD);
show("iterators of scripts");
function slide(s, slides) { if (slides) { let n = s.length; do { s[--n] += n; } while (n); } return s[1]; }
for (let i = 0; i < 300; i++) mix(slide(new Int32Array(i < 290 ? 2 : 5000), i >= 290));
function variables() { let a = 1, b = 2; const f = i => a + i, g = i => b + i; often(f); often(g); a = 5; often(f); often(g); b = 7; often(f); often(g); }
variables();
function putX(e, v) { e.x = v; }
const narrow = { x: 1, y: 2 }, wider = [{ x: 1, y: 2 }, { k: 1, x: 2, m: 3, n: 4 }, { k: 1, l: 2, m: 3, x: 4 }];
often(i => { putX(wider[i % 3], i); putX(narrow, i); if (i === 5) narrow.y = 3; return narrow.y + narrow.x; });
show("what comes late");
const order = [];
async function waits(i, what) { let t = i; for (let k = 0; k < 3; k++) { try { t += await what(k); } catch (e) { t += e; } order.push(t); } if (i % 97 === 0) throw t; return t; }
async function* both(n) { for (let k = 0; k < n; k++) yield await k; }
const awaited = [k => k, async k => k, async k => { throw k; }, k => ({ then: f => f(k) }), k => new Promise(f => queueMicrotask(() => f(k))), k => waits(1, v => v + k)];
(async () => {
  for (let i = 0; i < 6000; i++) await waits(i, awaited[i < 3000 ? 0 : i % 6]).catch(mix);
  for (let i = 0; i < 1500; i++) await Promise.allSettled([waits(i, awaited[i % 6]), waits(i + 1, awaited[(i >> 2) % 6])]);
  for (let i = 0; i < 1500; i++) for await (const x of both(3)) order.push(x);
  mix(order.join());
  show("awaits");
})();
let caught = 0, atTheEnd;
const deeper = n => (n === 0 ? 0 : 1 + new Function("f", "n", "return f(n)")(deeper, n - 1));
function recurse() { try { recurse(); } catch { caught++; try { atTheEnd = deeper(20); } catch (e) { atTheEnd = e.name; } } }
recurse();
mix((caught > 0) + atTheEnd);
let rejected = 0;
function promises() { new Promise(() => {}).catch(() => rejected++); promises(); }
function steps(list, n) { for (const x of list) steps(list, n - x || fail); }
for (const f of [promises, () => steps([1], 1e6)]) { try { f(); } catch (e) { mix(e.name); } }
show("the end of the stack");

let step = 1;
const fixed = { k: 5 };
function viaScope(i) { return i + step + fixed.k; }
often(viaScope);
step = 2; often(viaScope); fixed.k = 6; often(viaScope); P.prototype.m = function () { return -1; }; often(i => new Q(i).m());
show("what has been taken for granted");

function changesMidway(n) { let s = 0; for (let i = 0; i < n; i++) { s += helper(i); if (i === 30000) helper = j => 2 * j; } return s; }
let helper = j => j;
mix(changesMidway(60000));
show("in the middle of a loop");

often(i => { let r = ""; try { if (i % 1000 === 7) null.x; r += "a"; try { if (i % 500 === 3) throw i; } finally { r += "f"; } } catch (e) { r += typeof e; } return r; }, ...ODD);
often(i => { let s = 0; for (const v of [i, 1, 2]) { if (v === 2) break; s += v; } const [a, b = 4, ...c] = [i, undefined, 5, 6]; return s + a + b + c.length; }, ...ODD);
show("handlers and iterators");

const names = s => s.split("\n").slice(1, 4).map(l => l.trim().split(" ")[1].replace(/^\/.*/, "")).join();
function inner(i) { return i % 3000 === 5 ? names(new Error().stack) : i; }
function outer(i) { return inner(i); }
often(outer);
show("traces");

function rest(a, ...r) { return a + r.length + arguments.length; }
function passes() { return rest.apply(this, arguments); }
often(i => passes(i) + passes(i, 1, 2) + rest.call(null, i, i), ...ODD);
function deep(n) { return n === 0 ? 0 : 1 + deep(n - 1); }
often(i => deep(i & 7));
try { deep(1e7); } catch (e) { mix(e.name); }
show("arguments and depth");

const views = [new Int8Array(8), new Uint8ClampedArray(8), new Int16Array(8), new Uint32Array(8), new Float32Array(8), new Float64Array(new ArrayBuffer(128), 8, 8), [0, 0, 0], [0.5, 1.5], "text"];
for (const a of views) often(i => { if (a !== "text") a[i & 7] = i * 1.5; return a[i & 7] + " " + a[(i & 15) - 2] + a.length; }, ...ODD);
often(i => { const a = views[i % views.length]; return a.length + " " + a[1]; });
const gone = new Int32Array(8);
often(i => { if (i === "7") gone.buffer.transfer(); gone[1] = 5; return gone[1] + " " + gone.length; }, ...ODD);
show("elements");

const LATE = 11000;
function spreads(make, ...late) {
  const all = [make(), make()];
  often(i => { if (i === LATE) all.push(...late.map(f => f())); const o = all[i % all.length]; try { o.a = i; } catch {} return o.a + " " + o.b + o.c; });
}
const grown = (proto, ...names) => { const o = Object.create(proto); for (let k = 0; k < 9; k++) o["x" + k] = k; for (let k = 8; k >= 0; k--) delete o["x" + k]; for (const n of names) o[n] = n; return o; };
for (const late of [
  P => grown(P, "a", "b", "c"),
  P => { const o = grown(P, "a", "b", "c", "d", "e"); delete o.e; delete o.d; return o; },
  P => { const o = grown(P, "a", "z", "b", "c"); delete o.z; return o; },
  P => Object.setPrototypeOf(grown({}, "a", "b", "c"), P),
  P => { const o = Object.setPrototypeOf(grown({}), P); o.a = o.b = 1; o.c = 2; return o; },
  P => Object.assign(grown(P), { a: 1, b: 2, c: 3 }),
  P => Object.defineProperty(Object.defineProperty(grown(P, "a", "b"), "c", { value: 1, configurable: true }), "c", { writable: true, enumerable: true }),
]) { const P = {}; spreads(() => { const o = Object.create(P); o.a = 1; o.b = 2; o.c = 3; return o; }, () => late(P)); }
for (const close of [Object.freeze, Object.seal, Object.preventExtensions, o => Object.defineProperty(o, "b", { enumerable: false })]) {
  const P = {};
  spreads(() => { const o = Object.create(P); o.a = 1; o.b = 2; o.c = 3; return close(o); }, () => close(grown(P, "a", "b", "c")));
}
spreads(() => ({ q: 1, r: 2, s: 3, t: 4, a: 5, b: 6, c: 7 }), () => { const o = {}; for (const n of "qrstabc") o[n] = n; return o; });
spreads(() => ({ u: 1, v: 2, w: 3, a: 5, b: 6, c: 7 }), () => ({ ...{ u: 0, v: 2, w: 3, a: 5, b: 6, c: 7 } }), () => { const { n, ...rest } = { n: 1, u: 0, v: 2, w: 3, a: 5, b: 6, c: 7 }; return rest; });
function extend(o, i) { o.a = i; o.b = i; o.c = i; return o.h + o.a + o.c; }
const emptied = () => { const o = { h: 1, a: 0, b: 0, c: 0 }; delete o.c; delete o.b; delete o.a; return o; };
often(i => { const o = i < LATE || i & 1 ? emptied() : JSON.parse('{"h":2}'); return extend(o, i) + o.b; });
function during(o, f) { const before = o.k; f(o); return before + o.k + o.l; }
often(i => during({ k: i, l: 2, m: 3 }, i < LATE ? o => o : o => { for (const n of "nopq") o[n] = 1; for (const n of "qpon") delete o[n]; o.k = 7; }));
show("properties that are not within");
class Base { constructor(v) { this.p = v; this.q = v; this.r = v; this.s = v; } }
const kin = Array.from({ length: 12 }, (_, k) => (k === 3 ? class extends Base { set q(v) { mix("set" + v); } } : k === 5 ? class extends Base { get r() { return 1; } } : class extends Base {}));
often(i => tried(() => Object.keys(new kin[i % 12](i)).join()));
often(i => { if (i === LATE) Object.defineProperty(Base.prototype, "s", { set(v) { mix("late"); }, configurable: true }); return Object.keys(new Base(i)) + Object.keys(new kin[i % 12 === 5 ? 3 : i % 12](i)); });
often(i => { if (i === LATE) Object.defineProperty(Base.prototype, "s", { value: 1, writable: false }); return tried(() => Object.keys(new kin[0](i)).join()); });
often(i => { if (i === LATE) Object.setPrototypeOf(Base.prototype, new Proxy({}, { set: (t, k) => (mix(k), true) })); return tried(() => Object.keys(new kin[1](i)).join()); });
show("properties that are added");
const deck = Array.from({ length: 60 }, (_, k) => k), cards = "a\u{1f0a1}b\ud83c";
often(i => { const a = deck.slice(0, i % 61); let s = 0; for (let k = i & 31; k > 0; k--) s += a.shift() ?? 9; a[1] = i; return s + " " + a.length + a[0]; }, ...ODD);
often(i => { const a = Array.from({ length: i === LATE ? 3000 : 5 }, (_, k) => k), o = { a }; return o.a.shift() + o.a.shift() + o.a.unshift(i, i) + o.a.splice(1, 2).length + o.a.length + o.a.reverse()[0]; });
often(i => [cards.codePointAt(i % 5), "abc".codePointAt(i & 1), cards.codePointAt(i), i / 8, i / 0.5, i / 3, i / 2 ** 62].join(), ...ODD);
const place = { n: 0, valueOf() { deck.length = 2; return 1; } };
often(i => { const n = deck.length; return deck.indexOf(i & 7, i === LATE ? place : 0) + " " + n + deck.length + deck.includes(i) + deck.at(-1) + deck.lastIndexOf(1); }, ...ODD);
often(i => { if (i === LATE) deck.constructor = { [Symbol.species]: function () { deck.push(5); return []; } }; const n = deck.length; return deck.slice(0, 1).length + n + " " + deck.length; });
show("methods of arrays and text");

const chart = new Map([[1, 2], [3, 4], [5, 6]]), some = new Set([1, 2, 3]), row = [7, 8, 9];
function over(it, i, change) { let s = ""; for (const x of it) { if (i >= LATE) change(s.length); s += x; if (s.length > 12) break; } return s; }
function overPairs(it, i, change) { let s = ""; for (const [k, v] of it) { if (i >= LATE) change(s.length); s += k + "" + v; if (s.length > 12) break; } return s; }
const churn = c => n => { const [k] = c.keys(); c.delete(k); if (n < 4) c.add ? c.add(k) : c.set(k, n); else if (n > 8) c.clear(); };
for (const how of ["keys", "values", Symbol.iterator]) for (const c of [chart, some]) often(i => { const it = new c.constructor(c); return over(it[how](), i, churn(it)); });
for (const c of [chart, some]) often(i => { const it = new c.constructor(c); return overPairs(it.entries(), i, churn(it)); });
for (const how of ["keys", "values"]) often(i => { const a = row.slice(); return over(a[how](), i, n => (i & 1 ? a.push(n) : delete a[1])); });
often(i => { const a = row.slice(), it = a.entries(); return overPairs(it, i, n => (i & 1 ? (a.length = 1) : it.next())) + it.next().done; });
const couples = [[1, 2], [3], [], [4, 5, 6], "ab", new Set([7, 8]), 9, [, 1], Object.assign([1, 2], { [Symbol.iterator]: function* () { yield 0; } })];
often(i => tried(() => overPairs(i < LATE ? [[i, 1], [2, 3]] : [couples[i % 9], [1, 1]], 0)));
often(i => over(i < LATE ? "abc" : ["", cards, "x" + cards + i][i % 3], 0) + over(i % 3000 === 5 ? row : "de", 0));
const ofArrays = Object.getPrototypeOf(row.values()), ownNext = ofArrays.next;
often(i => { if (i === LATE) ofArrays.next = () => ({ done: true }); if (i === LATE + 50) ofArrays.next = ownNext; return overPairs(chart, 0) + overPairs([[1, 2]], 0); });
show("iterators that are built in");

{
  const base = { "": 1 }, child = Object.create(base);
  const empty = o => o[""];
  let sum = 0;
  for (let i = 0; i < 9000; i++) {
    if (i === 6000) base[""] = 5;
    sum += empty(child);
  }
  function Late() { for (const k of "abcdefghijklm") this[k] = 1; }
  const late = new Late(), above = Late.prototype;
  const lateSum = o => o.a + (o.z ?? 10) + (o.y ?? 100);
  for (let i = 0; i < 12000; i++) {
    if (i === 4000) late.z = 2;
    if (i === 8000) above.y = 3;
    sum += lateSum(late);
  }
  const exotic = [new Proxy({}, { get: () => 7 }), Object.create(new Proxy({}, { get: () => 9 })), Object.create(null)];
  for (const other of exotic) {
    const read = new Function("o", "return o.q");
    for (let i = 0; i < 6000; i++) sum += read(i < 3000 || i & 1 ? { q: 1 } : other) ?? 50;
  }
  const same = (a, b) => (a === b ? 1 : 0) + (a === "ab" ? 2 : 0);
  const parts = ["a", "b"];
  for (let i = 0; i < 6000; i++) sum += same(i & 1 ? "ab" : parts[0] + parts[1], i & 2 ? "ab" : i & 4 ? "ba" : parts.join(""));
  console.log("names that are empty, late or absent", sum);
}
{
  let sum = 0;
  const line = () => {
    class Top { m() { return 1; } get g() { return 2; } static s() { return 3; } toString() { return "t"; } }
    class Mid extends Top {}
    class Low extends Mid { up() { return super.m() + super.g; } }
    class Other { m() { return 10; } get g() { return 20; } set w(v) { sum += 1000; } get none() { return 40; } toString() { return "oo"; } }
    return { Top, Mid, Low, Other };
  };
  const uses = [
    "return o.m()", "return o.g", "return o.none ?? 5", "o = new k.Low(); o.w = 1; return Object.keys(o).length", "return o.up()",
    "o = new k.Low(); return (o instanceof k.Top ? 1 : 0) + (o instanceof k.Other ? 7 : 0)", "return (o instanceof k.Top ? 1 : 0) + (o instanceof k.Other ? 7 : 0)",
    "return ('' + o).length", "return k.Low.s ? k.Low.s() : 9", "return new k.Low().m()", "return 'none' in o ? 1 : 2",
  ];
  const changes = [
    k => Object.setPrototypeOf(k.Mid.prototype, k.Other.prototype), k => Object.setPrototypeOf(k.Low.prototype, k.Other.prototype),
    k => Object.setPrototypeOf(k.Top.prototype, k.Other.prototype), k => Object.setPrototypeOf(k.Mid, k.Other), k => Object.setPrototypeOf(line().Mid.prototype, null),
    k => Object.assign(k.Mid.prototype, { m: () => 100, none: 6, toString: () => "mid" }), k => { delete k.Top.prototype.m; k.Top.prototype.m = () => 50; },
    k => Object.defineProperty(k.Mid.prototype, "w", { set(v) { sum += 3; } }), k => Object.freeze(Object.assign(k.Top.prototype, { w: 1 })),
  ];
  for (const use of uses) for (const change of changes) {
    const k = line(), o = new k.Low(), f = new Function("k", "return o => { " + use + " }")(k);
    for (let i = 0; i < 1500; i++) {
      if (i === 1000) change(k);
      sum = (sum * 3 + f(o)) % 1000003;
    }
  }
  function Made() { this.a = 1; }
  const made = () => new Made().b ?? 1, isMade = o => (o instanceof Made ? 1 : 2), first = new Made();
  for (let i = 0; i < 9000; i++) {
    if (i % 1500 === 1499) Made.prototype = { b: i };
    sum += made() + isMade(first);
  }
  console.log("lines of prototypes that change", sum);
}
let seedOfSums = 49734321, seenSeed = 0;
{
  const next = odd => {
    seedOfSums = (seedOfSums + 0xd3a2646c) ^ (seedOfSums << 9);
    seedOfSums = (seedOfSums + 0xfd7046c5 + (seedOfSums << 3)) & 0xffffffff;
    seedOfSums = (0xffffffff - seedOfSums - 0x80000000) | 0;
    seedOfSums = (seedOfSums + odd) | 0;
    seedOfSums = (seedOfSums ^ 5) | 0;
    return seedOfSums;
  };
  const spy = { valueOf() { seenSeed ^= seedOfSums; return 3; } };
  const kept = x => { const whole = x + 0xfffffff0; return (whole >>> 4) + whole; };
  const points = ["\u{1f0d1}x", "x\u{1f0d1}", "\ud83c", "\udc00\ud800", "ab", "\u0100\ud83c\udca1"];
  const point = (s, k) => s.codePointAt(k) ?? -1;
  let sum = 0;
  for (let i = 0; i < 9000; i++) sum = (sum + next(i > 7000 && i % 50 === 0 ? spy : i) + kept(i - 4500) + point(points[i < 5000 ? 0 : i % 6], i < 5000 ? i & 1 : i & 3)) % 1000000007;
  console.log("large constants, stores of no use, code points", sum, seenSeed);
}
{
  const ahead = names => { const made = {}; for (const name of names) if (name === "b") made.b = 1; else made[name] = 2; return Object.keys(made).length; };
  const after = names => { let made, i = 0; do made = {}; while (++i < 2); for (const name of names) if (name === "b") made.b = 1; else made[name] = 2; return Object.keys(made).length; };
  let sum = 0;
  for (let i = 0; i < 6000; i++) sum += ahead(i & 1 ? ["a", "b", "c"] : ["b", "a"]) * 7 + after(i & 1 ? ["a", "b", "c"] : ["b", "a"]);
  console.log("made ahead of a loop", sum);
}
{
  const lists = [/^(?:break|case|if|in|do)$/, /^(break|case|x_1)$/, /^(?:break|)$/, /^(?:break|case)$/i, /^(?:break|case)$/m, /^(?:a|b)|(?:c|d)$/, /^(?:if|in)$/g, /^(?:if|in)$/y, /b|c/g];
  const words = ["break", "Break", "case", "if", "in", "", "do", "x_1", "breal", "bk", "a\ncase", "ax", "xd", "\u0100f", "i\u0166", "b".repeat(40), "abcabc"];
  let sum = 0;
  for (const list of lists) {
    const test = new Function("re", "return (s, o) => (re.test(s) ? 1 : 0) + re.lastIndex * 2 + (o.test(s) ? 4 : 0) + (re.exec(s)?.index ?? 9) + re.lastIndex")(list);
    const own = new RegExp(list.source, list.flags), exec = RegExp.prototype.exec;
    for (let i = 0; i < 3000; i++) {
      if (i === 2000) own.lastIndex = { valueOf() { sum++; return 0; } };
      if (i === 2400) RegExp.prototype.exec = function (s) { sum += 3; return exec.call(this, s); };
      if (i === 2500) RegExp.prototype.exec = exec;
      if (i === 2700) own.compile("^(?:bk|ax)$");
      sum = (sum * 3 + test(i === 2900 ? 5 : words[i % words.length], own) + RegExp.lastMatch.length) % 1000003;
    }
  }
  console.log("patterns", sum);
}
{
  const changes = [
    o => { o.m = () => 50; }, o => { delete o.a; }, o => { delete o.c; }, o => Object.setPrototypeOf(o, { m: () => 60 }), o => Object.freeze(o), o => Object.preventExtensions(o),
    o => Object.defineProperty(o, "b", { get: () => 70 }), o => Object.defineProperty(o, "b", { writable: false }), o => Object.assign(o, { x: 1, y: 2, z: 3, u: 4, v: 5, w: 6 }),
    o => { for (let i = 0; i < 200; i++) o["k" + i] = i; }, o => { o[0] = 1; }, o => Object.create(o), o => { delete o.a; o.a = 9; }, o => { o.none = 80; },
  ];
  let sum = 0;
  for (const change of changes) for (const isDict of [false, true]) {
    const Kind = new Function("return class { constructor() { this.a = 1; this.b = 2; this.c = 3; } m() { return 4; } }")();
    const made = () => { const o = new Kind(); if (isDict) { o.t = 1; o.s = 1; delete o.t; } return o; };
    const far = new Function("change", "return (o, now) => { let n = 0; for (let i = 0; i < 3; i++) n += i; if (now) change(o); try { n++; } finally { n++; } return n + arguments.length; }")(change);
    const use = new Function("far", "one", `return (o, now) => {
      let s = (o.a ?? 2) + o.b + (o.c ?? 6) + o.m() + (o.none ?? 5) + (one.a ?? 8);
      for (let i = 0; i < 2; i++) { s += (0, far)(o, now && i === 1) + (0, far)(one, now && i === 0); o.b = s & 7; s += (o.a ?? 7) + o.b * 3 + (o.c ?? 9) + o.m() + (o.none ?? 5) + (one.a ?? 3) + one.m() + (one.c ?? 1); }
      return s;
    }`)(far, made());
    const kept = made();
    for (let i = 0; i < 900; i++) sum = (sum * 3 + use(i & 1 ? kept : made(), i === 700 || i === 701)) % 1000003;
  }
  console.log("shapes that are trusted", sum);
}
{
  const lazy = /(a+)(b)?(c*)/, all = /a/g, texts = ["aab", "ac", "x", "aaa", "\u0100abcc"];
  const parts = (m, k) => (m === null ? "-" : m.length + m[0] + m[1] + m[2] + m[3] + m[4] + m[k]);
  const found = (re, s, k) => { const m = s.match(re); if (m !== null && k === 7) m[2] = "z"; if (m !== null && k === 8) m.length = 1; return m === null ? "" : m[1] + m.length + m[2]; };
  let sum = 0;
  for (let i = 0; i < 6000; i++) {
    const s = texts[i % 5], k = i < 4000 ? i & 3 : [0, -1, 1.5, "index", 7, 8, 1e10][i % 7];
    const text = parts(i > 5000 && i % 11 === 0 ? [1, , 3] : lazy.exec(s), k) + found(i > 4500 && i & 1 ? all : lazy, s, k);
    for (let j = 0; j < text.length; j++) sum = (sum * 31 + text.charCodeAt(j)) | 0;
  }
  console.log("groups", sum);
}
const refuses = x => { if (x & 1) throw new Error("odd"); return -x; };
class Refuses { constructor(x) { this.x = refuses(x); } get odd() { return refuses(this.x + 1); } }
often(i => { try { i = refuses(i); } catch { i += 5; } return i; });
often(i => { try { i = new Refuses(i); } catch { return i + 7; } try { i = i.odd; } catch { i = i.x; } return i; });
show("what a call that throws would have replaced");
{
  let sum = 0;
  const changes = [
    k => Object.setPrototypeOf(k.Low, k.Other), k => Object.setPrototypeOf(k.Mid, k.Other), k => Object.setPrototypeOf(k.home, { m: () => 30 }), k => { k.Low.count = -1; },
    k => Object.defineProperty(k.Low, Symbol.hasInstance, { value: () => false }), k => Object.defineProperty(k.Top, Symbol.hasInstance, { value: () => false }),
    k => Object.setPrototypeOf(k.Low, { [Symbol.hasInstance]: () => false, s: () => 8 }), k => Object.setPrototypeOf(k.Mid, Array), k => { k.home.__proto__ = null; },
  ];
  for (const change of changes) {
    const k = new Function(`class Top { constructor() { this.a = 1; } static s() { return 2; } } class Mid extends Top {} class Other { constructor() { this.a = 50; } static s() { return 7; } }
      class Low extends Mid { constructor() { super(); this.b = 3; } static t() { return super.s ? super.s() : 4; } }
      const home = { __proto__: { m: () => 5 }, m() { return super.m(); } };
      const use = o => { Low.count = (Low.count | 0) + 1; let s = (o instanceof Low ? 1 : 9) + Low.t(); try { s += new Low().a ?? 6; } catch { s += 11; } try { s += home.m(); } catch { s += 13; } return s; };
      return { Top, Mid, Low, Other, home, use };`)();
    const o = new k.Low();
    for (let i = 0; i < 1200; i++) {
      if (i === 900) change(k);
      sum = (sum * 3 + k.use(o)) % 1000003;
    }
  }
  console.log("what is above constructors", sum);
}
{
  const kept = [], odd = { valueOf() { return 2.5; } };
  const apart = f => { try { return f(); } finally { kept.length = 0; } };
  const now = f => f(), twice = f => f() + f(), keepIf = (f, i) => (i % 97 === 0 && kept.push(f), i);
  const all = [
    (i, v) => { let a = i, b = 1; const f = () => a + b; a += v; return f() + now(() => (b += v)) + f(); },
    (i, v) => { let a = i; const f = () => a; a = a * 2 + v; keepIf(f, i); a++; return (kept.pop()?.() ?? 0) + a; },
    (i, v) => { let a = i; { let b = v; { const g = () => a + b; a += 3; b += 1; return twice(g) + v * 2 + now(() => a); } } },
    (i, v) => { let a = 0; for (let k = 0; k < 3; k++) { const f = () => k + a; a += f() + v; if (i & 1) keepIf(f, i); } return a + (kept.pop()?.() ?? 0); },
    (i, v) => { let a = i; if (i & 1) a += 5; else now(() => a--); const f = () => a + v; return f(); },
    (i, v) => { let a = i; const f = () => late + a; let s = 0; try { if (i % 501 === 0) s = f(); } catch { s = -1; } let late = v; return s + f(); },
    (i, v) => { let a = i; try { a += now(() => { a++; if (i % 333 === 0) throw a; return v * 2; }); } catch (e) { a += e; } return a + now(() => a); },
    (i, v) => { let a = i, s = 0; for (let k = 0; k < 3; k++) s += now(() => a) + v; for (let k = 0; k < 2; k++) now(() => a++); return s + a; },
    (i, v) => { let a = i; const f = () => a, g = () => (a += v); const s = apart(g); return s + f() + apart(f); },
    (i, v) => { var a = i; function rec(n) { return n > 0 ? rec(n - 1) + a : v * 1; } return rec(i & 3); },
    (i, v) => { let a = i; const o = { get x() { return a; }, f: () => a++ }; o.f(); return o.x + v * 1; },
    (i, v) => { let a = i, f; do f = () => a; while (a++ & 1); a += v; return f(); },
  ];
  let sum = 0;
  for (const f of all) for (let i = 1; i < 3000; i++) sum = (sum * 3 + f(i, i > 2500 && i % 7 === 0 ? odd : i > 2000 && i % 5 === 0 ? 0.5 : 1) * 2) % 1000003;
  const values = o => { const s = typeof Symbol === "function" && Symbol.iterator, m = s && o[s]; return m.call(o); };
  const over = o => { let t = 0, it = values(o), r; for (r = it.next(); !r.done; r = it.next()) t += r.value ?? 9; return t + (it.next().done ? 1 : 0) + Object.keys(r).length; };
  const one = o => { const r = values(o).next(); return r.done ? -1 : r.value ?? 7; };
  const rows = [[1, 2], [], [, 3], new Set([4]), "", new Uint8Array(2), [1, 2].keys(), Object.assign([5], { [Symbol.iterator]: () => [6].values() })];
  for (let i = 0; i < 5000; i++) sum += over(rows[i < 3000 ? i & 1 : i & 7]) + one(rows[i < 3500 ? i & 1 : i & 7]);
  console.log("scopes that are not made, steps by hand", sum);
}
{
  const all = [1, "a", "\0none", 0, -0, 1.5, NaN, null, undefined, true, false, {}, "", 7n, Symbol.iterator, "ab".slice(0, 1), 2 / 2];
  const test = v => (v === 1 ? 1 : 0) + (v === "a" ? 2 : 0) + (v === "\0none" ? 4 : 0) + (v === 0 ? 8 : 0) + (v ? 16 : 0) + (v === "b" || v === "" ? 32 : 0) + (v !== 1.5 ? 64 : 0) + (v === "a" ? v.length : 0);
  const names = { a: 1, b: 2 }, has = Object.prototype.hasOwnProperty;
  const extra = (o, p) => { let n = 0; for (const k in o) n += (has.call(names, k) ? 1 : 5) + (has.call(o, k) ? 2 : 0) + (p[k] ?? 9) + (names[k] ?? 3); return n; };
  let sum = 0;
  for (const usual of [1, "a", 0]) {
    const f = new Function("return " + test)();
    for (let i = 0; i < 2000; i++) sum = (sum * 3 + f(i < 1000 ? usual : all[i % all.length])) % 1000003;
  }
  for (let i = 0; i < 3000; i++) sum += extra(i & 1 ? { a: 1, c: 2 } : { a: 1, b: 3 }, i < 2000 ? { a: 4, c: 5 } : { c: 6 });
  console.log("careful tests", sum);
}
{
  let log = 0;
  class Traps { get(t, k) { return k === "x" ? t.x + 100 : t[k]; } }
  const own = t => new Proxy(t, { get: (t, k, r) => (log++, Reflect.get(t, k)) }), fixed = Object.freeze({ x: 5 }), gone = Proxy.revocable({ x: 1 }, {});
  gone.revoke();
  const all = [{ x: 1 }, own({ x: 2 }), own({ get x() { return 3; } }), new Proxy({ x: 4 }, new Traps()), new Proxy({ x: 6 }, {}), new Proxy(fixed, { get: () => 7 }), gone.proxy, "s", null,
    new Proxy({ x: 8 }, { get: Reflect.get }), own(own({ x: 9 })), new Proxy({}, { get() { throw 1; } })];
  const x = o => { try { return o.x ?? 20; } catch (e) { return e instanceof TypeError ? 30 : 40; } };
  const words = ["a", "bc", "def"], find = (a, v) => a.indexOf(v) * 2 + (a.includes(v) ? 1 : 0);
  const rows = [words, [1, 2.5, NaN, -0], [, undefined, 3], [words, null], Object.freeze(["bc"]), [7n], Object.assign(["a"], { more: 1 })], sought = ["bc", "b" + "c".repeat(1), 2.5, NaN, 0, undefined, null, words, 7n, 3];
  const put = (o, k, v) => { o[k] = v; }, three = (o, v) => (put(o, "p", v), put(o, "q", v), put(o, "p", v + 1), o);
  const copy = (from, to) => { for (const k in from) to[k] = from[k]; return to; }, read = (o, k) => o[k];
  const above = { set q(v) { log += 3; }, get r() { return 11; } };
  const into = [() => ({}), () => Object.create(null), () => Object.create(above), () => Object.preventExtensions({}), () => ({ q: 1 }), () => Object.create(Object.freeze({ p: 1 }))];
  let sum = 0;
  for (let i = 0; i < 6000; i++) {
    const late = i > 3000, o = into[late ? i % 6 : i & 1];
    sum = (sum * 3 + x(all[late ? i % all.length : i & 1]) + find(rows[late ? i % 7 : 0], late ? sought[i % 10] : words[i % 3]) + Object.keys(three(o(), i)).length) % 1000003;
    sum += Object.keys(copy({ p: 1, q: 2, z: 3 }, o())).length + (read(into[2](), i & 1 ? "r" : "s") ?? 2) + (Reflect.has(into[2](), i & 1 ? "q" : "s") ? 1 : 0);
    if (i === 4500) Object.defineProperty(Object.prototype, "z", { set(v) { log += 5; }, configurable: true });
    if (i === 5000) delete above.q, delete Object.prototype.z;
  }
  console.log("proxies at times, searches, names", sum, log);
}
{
  const code = v => (typeof v === "string" ? v.length * 7 + (v.charCodeAt(0) | 0) + (v.charCodeAt(v.length - 1) | 0) : +v);
  const cuts = [(s, a, b) => s.slice(a, b), (s, a) => s.slice(a), (s, a, b) => s.substring(a, b), (s, a) => s.substring(a), (s, a, b) => s.substr(a, b), (s, a) => s.substr(a)];
  const finds = ["indexOf", "includes", "startsWith", "lastIndexOf", "endsWith"].flatMap(name => [new Function("s", "t", `return s.${name}(t)`), new Function("s", "t", "a", `return s.${name}(t, a)`)]);
  const turns = ["toLowerCase", "toUpperCase", "trim", "trimStart", "trimEnd"].map(name => new Function("s", `return s.${name}()`));
  const texts = ["  Abc abc ", "", "a", "\u00c4\u20acbc\u00df ", "abc".repeat(20) + " ", new String("xbc")], odd = [0.5, undefined, NaN, "2", -Infinity, 2 ** 31, null, { valueOf: () => 1 }];
  const tag = Object.prototype.toString, name = v => tag.call(v).slice(8, -1), whole = v => tag.call(v), truth = v => Boolean(v), point = n => { try { return String.fromCodePoint(n); } catch { return "?"; } };
  const tagged = [{}, [], new Map(), new Date(0), null, undefined, 1, "s", true, 1n, Symbol(), () => {}, /x/, new Error(), (function () { return arguments; })(), { [Symbol.toStringTag]: "a" + Math.floor(1.5) },
    { [Symbol.toStringTag]: 5 }, Array.prototype, new Uint8Array(1), new Proxy([], {}), { get [Symbol.toStringTag]() { return "got"; } }];
  const define = Object.defineProperty, named = (f, value) => define(f, "name", { value, configurable: true }), hide = (o, k, value) => { try { return define(o, k, { value, writable: true }); } catch { return []; } };
  const show = (f, value) => define(f, "name", { value, enumerable: true }), about = f => JSON.stringify([Object.getOwnPropertyDescriptor(f, "name"), Reflect.ownKeys(f)]);
  const map = new Map(), set = new Set(), keyed = (m, s, k) => { try { return m.set(k, k).size + s.add(k).size + (m.get(k - 1) ?? 3) + m.has(k - 2) + s.has(k - 3) + m.delete(k - 4) + s.delete(k - 5); } catch { return -1; } };
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    const late = i > 2500, s = texts[i % (late ? 6 : 5)], a = late && i % 7 === 0 ? odd[i & 7] : (i % 13) - 4, b = late && i % 5 === 0 ? odd[(i >> 3) & 7] : (i % 11) - 3;
    for (const f of cuts) sum = (sum * 3 + code(f(s, a, b))) % 1000003;
    for (const f of finds) sum = (sum * 3 + code(f(s, late && i % 9 === 0 ? 1 : ["bc", "", "a", " "][i & 3], a))) % 1000003;
    for (const f of turns) sum = (sum * 3 + code(f(s))) % 1000003;
    const v = tagged[i % (late ? tagged.length : 18)];
    sum += code(name(v)) + code(whole(v)) + truth(v) + truth(a) + code(point(late ? [65, 0x1f600, -1, 0x110000, 1.5, "66"][i % 6] : 65 + i * 20));
    sum += about(named(function own() {}, i & 1 ? "own" : "other")).length + about(show(function own() {}, "own")).length + Reflect.ownKeys(hide(late && i % 3 === 0 ? [5, Object.freeze({}), new Proxy({}, {})][i % 9 / 3] : {}, i & 1 ? "k" : i, v)).length;
    sum += keyed(late && i % 4 === 0 ? Object.create(Map.prototype) : map, late && i % 6 === 0 ? map : set, i & 63);
    if (i === 3500) Object.prototype.enumerable = true;
    if (i === 3600) delete Object.prototype.enumerable, (Date.prototype[Symbol.toStringTag] = "When");
  }
  delete Date.prototype[Symbol.toStringTag];
  console.log("texts, tags, definitions, maps", sum);
}
{
  const kept = [], shared = /b+/g, sticky = /a/y, odd = { toString: () => "abba" };
  const all = [s => +/ab/.test(s), s => +/b/g.test(s), s => +/a/y.test(s), s => s.replace(/b/g, "xy").length, s => s.replace(/a/y, "").length, s => s.replace(/(b)/, "[$1]").length, s => s.replace(shared, "-").length + shared.lastIndex,
    s => s.replace(sticky, "-").length + sticky.lastIndex, (s, i) => { const r = /b/g; if (i % 50 === 0) kept.push(r); return +r.test(s) + r.lastIndex + (kept[0] === r ? 9 : 0); },
    (s, i) => { const r = /b/; r.lastIndex = i & 3; return +r.test(s) + r.lastIndex; }, (s, i, v) => { const r = /a/; const n = v * 2; return n + r.test(s) + r.source.length; },
    s => { let n = 0; for (let k = 0; k < 2; k++) { const r = /a|b/g; while (r.test(s)) n++; } return n; }, s => (/(a)(b)/.test(s) ? RegExp.$2.length : 5), (s, i, v) => "abc".replace(/b/, v).length];
  const exec = RegExp.prototype.exec, replace = RegExp.prototype[Symbol.replace];
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    for (const f of all) try { sum = (sum * 3 + f(i > 2500 && i % 7 === 0 ? odd : ["abba", "b", "", "aab"][i & 3], i, i > 2000 && i % 9 === 0 ? 0.5 : i > 2200 && i % 11 === 0 ? "7" : 1)) % 1000003; } catch { sum += 11; }
    if (i === 3000) RegExp.prototype.exec = function (s) { sum++; return exec.call(this, s); };
    if (i === 3200) RegExp.prototype.exec = exec, (RegExp.prototype[Symbol.replace] = () => "four");
    if (i === 3400) RegExp.prototype[Symbol.replace] = replace;
  }
  console.log("patterns that are not made", sum);
}
{
  const none = Object.freeze([]), cold = Object.freeze([1, 2, 3]), spelt = Object.freeze([4, 5]), holes = Object.freeze([, 6]), late = [7, 8];
  class Row extends Array {}
  const rows = [[1, 2], none, cold, late, spelt, holes, Object.freeze(Row.of(9)), new Set([3]), "ab", Object.seal([2])], told = [];
  const all = [a => { let s = 0; for (const x of a) s += x ?? 9; return s; }, a => a.length ?? 5, (a, i) => a[i & 3] ?? 7, a => [0, ...a, ...a].length, a => { const [x = 4, y = 6] = a; return x + y; },
    a => a.map((x, k, whole) => (whole === a ? x : 99)).length, a => a.flatMap(x => (x & 1 ? cold : x & 2 ? none : x)).length, a => +a.some(x => x > 2) + a.filter(x => x).length, a => { "use strict"; a[0] = a[0]; return 1; },
    a => { for (const x of a) if (x > 1) return x; return -1; }, (a, i) => { let s = 0; for (let k = 0; k < a.length; k++) s += a[k] * (i > 3000 && i % 9 === 0 ? 0.5 : 1); return s; }, a => a.push(1) + a.pop(),
    (a, i, v) => `${v}|${i}|${a.length}`.length + ("" + v).length, (a, i, v) => String(v).length, (a, i) => { const m = new Map(), s = new Set(); m.set(i, a); s.add(i).add(a); return m.size + s.size + (m.get(i) === a); }];
  const odd = [1.5, "text", null, undefined, true, 7n, Symbol("s"), { toString: () => (told.push(1), "o") }];
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    for (const f of all) try { sum = (sum * 3 + +f(rows[i < 1000 ? 0 : i % (i < 2500 ? 4 : 10)], i, i < 1500 ? "w" : i < 2000 ? i : odd[i & 7]) || 3) % 1000003; } catch { sum += 11; }
    if (i === 1500) Object.freeze(late);
    if (i === 2700) Object.getOwnPropertyDescriptors(spelt);
  }
  console.log("frozen arrays, texts of values", sum, told.length);
}
{
  const make = Function("return [function () { return this * 3 / 2 }, function (k) { return k - this + 1 }, function (k) { return k > 2900 ? typeof this : this - 1 }, function (k) { const t = this; if (k % 500 === 7) Number.prototype.last = t; return t + t }, function () { return this === this && this == +this ? 1 : 0 }]");
  const names = ["half", "less", "kind", "kept", "same"], usual = Number.prototype.valueOf;
  make().forEach((f, k) => (Number.prototype[names[k]] = f));
  const use = (x, i) => x.half() + x.less(i) + (x.kind(i) + "").length + x.kept(i) + x.same();
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    sum = (sum + use(i < 1500 ? i / 4 : i < 2000 ? i : i & 1 ? i * 1.5 : i, i)) % 1000003;
    if (i === 3000) Number.prototype.valueOf = function () { "use strict"; return usual.call(this) + 1; };
    if (i === 3200) Number.prototype.valueOf = usual;
    if (i === 3500) Object.prototype[Symbol.toPrimitive] = function () { return 5; };
    if (i === 3600) delete Object.prototype[Symbol.toPrimitive];
  }
  console.log("numbers as this", sum, typeof (0).last, +(0).last);
  for (const name of [...names, "last"]) delete Number.prototype[name];
}
{
  const starts = new Uint32Array([0, 3, 6, 9]), links = new Uint16Array([1, 9, 0, 2, 0, 0, 65535, 3, 0, 65535, 0, 0]);
  const walk = k => { let s = 0; for (let i = starts[k], n = 0; n < 5; i += 3, n++) { if (links[i] === 65535) i = (links[i + 1] - 3) | 0; s += i; } return s; };
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    sum = (sum + walk(i & 3)) % 1000003;
    if (i === 3000) starts[1] = 4294967290;
  }
  console.log("unsigned at the start of a loop", sum);
}
{
  const many = k => { let a = k, b = 1, c = 2, d = 3, e = 4; a++, b++, c++, d++, e++; return x => x + e + (x < 0 ? a + b + c + d : 0); };
  const few = k => { let a = k; a++; return x => x - a; };
  const first = (f, g) => (g ? f(1) : 0);
  const sum = (f, n) => { let s = f.length; s += first(f, n & 1); for (let i = 0; i < n; i++) s += f(i); return s; };
  const all = [1, 2, 3, 4, 5, 6, 7, 8];
  let t = 0;
  for (let i = 0; i < 6000; i++) {
    const f = i > 1500 && i % 40 === 0 ? few(i) : many(i);
    t = (t + sum(f, 9 + (i & 1)) + all.map(f)[3] + all.findIndex(f) + all.filter(f).length) % 1000003;
  }
  const below = (a, b, n) => { let s = 0; for (let i = 0; i < n; i++) s += a < b ? i : 1; return s; };
  for (let i = 0; i < 6000; i++) t += i > 1500 && i % 40 === 0 ? below(i & 64 ? 3n : "a", i & 128 ? null : 7, 9) : below("k" + (i & 3), "k2", 9) + below("k2", "k" + (i & 3), 3);
  const skip = (text, what) => { let k = 0; while (k < text.length) { const c = text.charAt(k); if (what instanceof RegExp) { if (!what.test(c)) return k; } else if (!what.includes(c)) return k; k++; } return k; };
  for (let i = 0; i < 3000; i++) t += skip("  ,;x" + i, i > 2500 && i % 3 === 0 ? /\s/ : i > 2800 && i % 3 === 1 ? [" ", ","] : " ,;");
  console.log("what rises out of a loop and what stays", t);
}
{
  class P { constructor(a) { this.a = a; this.b = a + 1; this.c = [a]; } both(q, k) { const t = k & 1 ? q.a : q.b; return t + q.c.length + this.a; } }
  const grow = (q, k) => { q.last = k; q.more = 1; q.last += 1; };
  const change = (o, k) => { if (k % 401 === 0) delete o.b; if (k % 403 === 0) Object.defineProperty(o, "c", { get: () => [1, 2] }); if (k % 405 === 0) for (let j = 0; j < 20; j++) o["x" + j] = j; };
  const all = [(o, k) => { let t; if (k & 1) t = o.a; else { change(o, k); t = o.a; } return t + (o.b ?? 3) + o.c.length; }, (o, k) => { let t; if (k & 1) t = o.a, change(o, k); else t = o.b; return (t ?? 5) + o.c[0]; },
    (o, k) => { let s = 0; for (let j = 0; j < 4; j++) { const e = j & 1 ? o.c : o.c; if (j === 2) change(o, k); s += e.length + (o.b ?? 1); } return s; }, (o, k) => new P(k).both(o, k) || 1,
    (o, k, v) => { if (typeof v === "string") k = v.length; else if (typeof v === "number") k = v; else return -1; return v + k; }, (o, k, v) => { const n = k & 2 ? v.length : v.length + 1; return (n || 0) + (v[0] ?? 2); },
    (o, k) => { const q = k & 1 ? { a: 1, b: 2, c: 3, d: 4 } : { e: 1, f: 2, g: 3, h: 4, i: 5, j: 6 }; grow(q, k); return q.last + q.more; },
    (o, k) => { const pick = q => { if (k & 1) return q.a; if (k & 2) return q.b; return q.c; }; return pick(o) + o.a; }];
  const values = ["text", 7, [1, 2], null, { length: 3 }, new Uint8Array(2)], others = [k => new P(k), k => ({ a: 1, b: 2, c: [3] }), k => ({ c: [1], b: k, a: 2 }), k => [k], k => null];
  let sum = 0;
  for (let i = 0; i < 5000; i++) for (const f of all) try { for (const c of String(f(others[i < 2500 ? 0 : i % 5](i), i, values[i < 1200 ? 0 : i < 2000 ? 2 : i % 6]))) sum = (sum * 31 + c.charCodeAt(0)) | 0; } catch { sum += 13; }
  console.log("what is known where ways meet", sum);
}
{
  const A = Symbol("a"), B = Symbol("b");
  class Base { constructor(k) { this["f" + (k % 12)] = k; this.kind = k & 1 ? A : B; } get isA() { return this.kind == A; } get twice() { return this.isA ? 2 : A != this.kind ? 3 : 4; } }
  class Other extends Base { get isA() { return super.isA ? 5 : 6; } }
  const odd = [k => new Other(k), k => ({ isA: 7, twice: 8 }), k => Object.defineProperty(new Base(k), "isA", { get: () => 9 }), k => Object.assign(new Base(k), { kind: { [Symbol.toPrimitive]: () => A } }), k => "text", k => new Proxy(new Base(k), {}), k => null];
  const use = o => +o.isA + o.twice;
  let sum = 0;
  for (let i = 0; i < 5000; i++) {
    try { sum = (sum * 3 + (use(i < 2500 || i % 3 ? new Base(i) : odd[i % 7](i)) || 1)) % 1000003; } catch { sum += 17; }
    if (i === 2000) Object.defineProperty(Base.prototype, "twice", { get() { return this.kind == B ? 10 : 11; } });
    if (i === 4000) Object.defineProperty(Base.prototype, "isA", { value: 12 });
    if (i === 4500) Object.defineProperty(Base.prototype, "twice", { get: undefined });
  }
  console.log("getters among many shapes, symbols compared loosely", sum);
}
{
  const told = new Set(), note = e => told.add(e.stack.split("\n").slice(1, 5).map(l => l.trim().split(" ")[1].replace(/^[/(].*/, "")).join());
  const same = function (a) { return a; }, applies = list => { try { same.apply(undefined, list); } catch (e) { note(e); } };
  const throws = function throws(v) { try { throw new RangeError("r" + v); } catch (e) { note(e); } return v; };
  const last = function last(o, p, i) { "use strict"; return throws.call(null, i); }, all = [last, Math.max, last.bind(null)];
  for (let i = 0; i < 3000; i++) applies(1), all[i % 3](i, i, i);
  console.log("natives in traces", [...told].sort().join(";"));
}
{
  const among = c => c === 43 || c === 45 || c === 46 || c === 95, pick = c => { switch (c) { case 0: return 1; case 1: return 2; case 2: return 3; case 3: return 4; case 5: return 6; default: return 7; } };
  const odd = [null, 45, "45", 1.5, -0, 2 ** 31, 4.5 - 1.5, true, undefined, -2147483648, 45n, {}];
  function* lines(all) { let at = 0, a, b; for (const line of all) { let rest = line; { let n = 0; const one = () => rest + n + at, two = () => ++n; at++; a = one; b = two; yield b() + a(); } } }
  let sum = 0;
  for (let i = 0; i < 4000; i++) { const c = i < 1000 ? i & 63 : odd[i % 12]; sum = (sum * 3 + among(c) + pick(c) + pick(i / 2) + pick(i > 5)) % 1000003; }
  for (let i = 0; i < 300; i++) for (const it of lines([1, 2, 3, i, 5, 6, 7, 8, 9, 10])) sum = (sum + it) % 1000003;
  console.log("tables for what may be no number, scopes in scopes", sum);
}
{
  const kept = /(a)(b)?/, everywhere = /a/g, sticky = /a/y, told = [], usual = RegExp.prototype[Symbol.match];
  const all = [t => /(a+)(b)?/.exec(t)?.[1] ?? "-", t => t.match(/(b)/)?.index ?? -1, t => t.match(/a/g)?.length ?? 0, t => kept.exec(t)?.length ?? 0, t => everywhere.exec(t)?.index + "," + everywhere.lastIndex,
    t => t.match(sticky) + "," + sticky.lastIndex, t => t.match(everywhere) + "," + everywhere.lastIndex, t => /a/y.exec(t) + "," + t.match(/b/y), t => (/(?<n>b)/d.exec(t), RegExp.$1 + RegExp.lastMatch), t => t.match(kept)?.input,
    (t, o) => { let s = ""; for (const k in o) s += k; return s; }, (t, o, i) => { let s = ""; for (const k in o) { if (i % 7 === 0) delete o.b; s += k + o[k]; } return s; }];
  const texts = ["aab", "b", "", "xaxa", "ab\u1234a"], odd = [5, null, { toString: () => "ab", match: () => "m" }];
  const objects = [i => ({ a: 1, b: 2 }), i => ({ b: i, c: 1 }), i => [1, 2], i => null, i => "ab", i => new Proxy({ p: 1 }, { ownKeys: o => (told.push(1), ["p"]) }), i => Object.create({ up: 1 }), i => new Uint8Array(2)];
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    for (const f of all) try { for (const c of String(f(i > 3000 && i % 11 === 0 ? odd[i % 3] : texts[i % 5], objects[i < 2000 ? i & 1 : i & 7](i), i))) sum = (sum * 31 + c.charCodeAt(0)) | 0; } catch { sum += 19; }
    if (i === 3300) kept.exec = () => null;
    if (i === 3600) RegExp.prototype[Symbol.match] = function (t) { told.push(2); return usual.call(this, t); };
    if (i === 3800) Object.prototype.late = 1;
  }
  delete Object.prototype.late;
  RegExp.prototype[Symbol.match] = usual;
  console.log("exec, match, names", sum, told.length);
}
{
  const pad = "s += a * 3; s ^= s >> 2; ".repeat(40), make = (head, tail) => Function("more", `return function (${head}) { let s = arguments.length; ${pad} ${tail} }`)(i => [i, i].concat(i).length);
  const few = make("a", "s += more(a); for (let i = 1; i < arguments.length; i++) s += arguments[i]; return s"), many = make("a, b, c, d, e, f", "return s + more(a) + (e ?? 1) + (f ?? 2) + arguments.length");
  const Made = make("a", "this.v = s + more(a) + arguments.length + (new.target === undefined ? 0 : new.target.name.length)"), deep = make("a, f", "return a > 0 ? f(a - 1, f, a, a) + arguments.length : s");
  const throws = make("a", "if (a % 50 === 0) throw arguments[1]; return s");
  class Below extends Made { constructor(a) { super(a, a, a); } }
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    sum = (sum + few(i) + few(i, 1, 2, 3, 4, 5, 6) + many(i) + many(i, 1, 2, 3, 4) + many(i, 1, 2, 3, 4, 5, 6, 7) + new Made(i).v + new Made(i, i).v + new Below(i).v + deep(i % 700 === 0 ? 3000 : i & 3, deep)) % 1000003;
    try { sum += throws(i, 5) & 7; } catch (e) { sum += e + few(e, e); }
  }
  console.log("functions that take all their arguments", sum);
}
{
  const all = [1, 2, 3, 7, 8, 10, 49, 1000003, 1073741824, 2147483647, 2147483648, 4294967296, 4294967297, 2 ** 51, 2 ** 52 - 1, 2 ** 52].map(q => [q, Function("p", `return p % ${q}`), Function("p", `return p % ${q} ? 1 : 2`)]);
  const odd = [-0, -1, -8, 0.5, -0.5, NaN, Infinity, -Infinity, 2 ** 52, 2 ** 53, 2 ** 53 + 2, 1e300, 5e-324, 2 ** 52 - 0.5, 2 ** 63, 2 ** 64];
  const steps = n => { let s = 0; while (n !== 1) (n = n % 2 ? 3 * n + 1 : n / 2), s++; return s; };
  let seed = 1.5, text = "", sum = 0;
  for (let i = 0; i < 3000; i++) {
    seed = (seed * 16807) % 2147483647;
    for (const [q, rest, truth] of all) {
      const near = q * Math.floor(seed % 2097152), p = i > 2000 && i % 5 === 0 ? odd[i & 15] : i % 3 === 0 ? 2 ** 32 + Math.floor(seed) : i % 3 === 1 ? near + 2 ** 32 * q : i > 1000 ? near - near / 2 ** 53 : near + 2 ** 33;
      text = Object.is(rest(p), -0) ? "-0" : String(rest(p));
      for (const c of text) sum = (sum * 31 + c.charCodeAt(0) + truth(p)) | 0;
    }
  }
  console.log("remainders", sum, steps(113383), steps(27));
}
{
  const all = "i/3|0;i/2|0;~~(i/8);i/1000003|0;Math.floor(i/10);Math.floor(i/2);Math.trunc(i/7);Math.floor(i*.25);Math.floor(i*.1);Math.floor(i/2147483647);Math.floor(i/1.5);1/Math.trunc(i/9);x**2;x**3;x**4;x**.5;Math.pow(x,.5);Math.pow(x,3);2**i;Math.pow(2,i);2**x;Math.sign(i);1/Math.sign(x);Math.random()<1;Math.expm1(x)>x-1;Math.log1p(x)<x+1;Math.round(Math.sin(x)*1e9);Math.round(Math.cos(x*1e5)*1e9);Math.round(Math.tan(x*1e7)*1e3);Math.round(Math.log(x)*1e9);Math.round(Math.exp(x/1e3)*1e6)";
  const ints = [-1, -7, -2147483648, 2147483647, 0, 1023, 1024, -1022, -1023, -1074, -1075], reals = [-0, 0, -Infinity, Infinity, NaN, -2.5, 1e-310, 1e200, 4];
  let sum = 0;
  for (const f of all.split(";").map(e => Function("i", "x", "return " + e))) for (let k = 0; k < 2500; k++) for (const c of String(f(k < 2000 ? k : ints[k % 11], k < 2000 ? k + 0.37 : reals[k % 9]))) sum = (sum * 31 + c.charCodeAt(0)) | 0;
  console.log("quotients, powers, signs", sum);
}
{
  const once = Function("a", "k", "f", "let s = 0; const b = [k, k + 1], o = { n: k }; for (let r = 0; r < 3; r++) { const c = [r]; for (let i = 0; i < 3000; i++) { s = (s + a[i & 1] + k + f(i) + b[1] + o.n + c[0]) % 1000003; if (i === 2000) globalThis.gc?.(), o.n++, (b[1] = r / 2); } } return s");
  console.log("what runs once, and then again", once([1, 2], 3, i => i), once("ab".split("").map(c => c.charCodeAt(0)), 0.5, Math.abs), once(new Uint8Array([4, 5]), 7, i => -i));
}
// what a loop knows of the heap from the round before
{
  const c = { n: 0, inc() { this.n = (this.n + 1) & 1023; } };
  for (let i = 0; i < 3000; i++) c.inc();
  const twice = (a, b, n) => { for (let i = 0; i < n; i++) { a.v = a.v + 1; b.v = b.v * 2 % 1000; } return a.v + " " + b.v; };
  const back = (a, b, n) => { for (let i = 0; i < n; i++) { const was = a.v; b.v = 7; a.v = was + 1; } return a.v + " " + b.v; };
  const other = (a, b, n) => { let s = 0; for (let i = 0; i < n; i++) { a.v = a.v + 1; s += b.v; } return s; };
  const one = { v: 1 }, two = { v: 1 };
  for (let k = 0; k < 40; k++) twice(one, two, 50), back(one, two, 50), other(one, two, 50);
  console.log(c.n, twice(one, two, 9), twice(one, one, 9), back(one, one, 9), other(one, one, 9), other({ v: 2147483640 }, two, 20));
  const grows = (o, n, by) => { for (let i = 0; i < n; i++) o.sum = o.sum + by; return o.sum; };
  for (let k = 0; k < 40; k++) grows({ sum: 0 }, 50, 3);
  console.log(grows({ sum: 0 }, 50, 1e8), grows({ sum: 0.5 }, 5, 1), grows({ sum: "a" }, 3, 1), grows({ sum: 1 }, 0, 1), grows({}, 2, 1), grows({ x: 1, sum: 2 }, 3, 0.25));
  const none = (o, n) => { for (let i = 0; i < n; i++) o.n = o.n + 1; return n; };
  for (let k = 0; k < 40; k++) none({ n: 1 }, 50);
  console.log(none(null, 0), none(undefined, 0), none(5, 2));
  let total = 0, real = 0.5;
  const add = x => { total = (total + x) | 0; real += x / 4; };
  for (let i = 0; i < 3000; i++) add(i);
  const skips = (o, n) => { for (let i = 0; i < n; i++) { if (i % 3 === 0) continue; o.n = o.n + i; } return o.n; };
  const resets = (o, n) => { for (let i = 0; i < n; i++) { o.n = o.n + 1; if (o.n > 10) o.n = 0; } return o.n; };
  const nests = (o, n) => { for (let i = 0; i < n; i++) { for (let j = 0; j < 5; j++) o.n = o.n + j; if (i === n - 2) o.n = "x"; } return o.n; };
  const throws = (o, n) => { try { for (let i = 0; i < n; i++) { o.n = o.n + 1; if (i === 777) null.x; } } catch { return -o.n; } return o.n; };
  const calls = (o, f, n) => { for (let i = 0; i < n; i++) { o.n = o.n + 1; f(o); } return o.n; };
  const byKey = (o, k, n) => { for (let i = 0; i < n; i++) { o.n = o.n + 1; o[k] = 5; } return o.n; };
  function* yields(o) { for (let i = 0; i < 400; i++) { o.n = o.n + 1; yield o.n; } }
  const seen = { n: 0 };
  let sum = 0;
  for (const v of yields(seen)) sum += v, (seen.n += 2);
  for (let k = 0; k < 40; k++) skips({ n: 0 }, 40), resets({ n: 0 }, 40), nests({ n: 0 }, 1), throws({ n: 0 }, 40), calls({ n: 0 }, o => o, 40), byKey({ n: 0, m: 0 }, "m", 40);
  console.log(total, real, sum, skips({ n: 0 }, 100), resets({ n: 0 }, 100), nests({ n: 0 }, 50), throws({ n: 0 }, 1000), calls({ n: 0 }, o => (o.n *= 2), 20), byKey({ n: 0, m: 0 }, "n", 9));
  const early = n => { const f = () => { for (let i = 0; i < n; i++) late = late + 1; }; if (n === 3) f(); let late = 0; f(); return late; };
  for (let k = 0; k < 40; k++) early(50);
  try { early(3); } catch (e) { console.log(e.name, early(0)); }
}

// accessors and data of what there is only one of
{
  const acc = { _v: 0, get v() { return this._v; }, set v(x) { this._v = x; } };
  const step = n => { for (let i = 0; i < n; i++) acc.v = (acc.v + 1) & 255; return acc.v; };
  const out = [step(2000)];
  Object.defineProperty(acc, "v", { set(x) { this._v = x * 2; } });
  out.push(step(500));
  Object.defineProperty(acc, "_v", { writable: false });
  out.push(step(500));
  delete acc.v;
  out.push(step(500));
  class K { static n = 0; static m = 1; static inc() { K.n = K.n + K.m; } static set both(x) { K.n = K.m = x; } }
  const bump = n => { for (let i = 0; i < n; i++) K.inc(); return K.n; };
  out.push(bump(2000));
  K.both = 3;
  out.push(bump(2000));
  K.inc = () => { K.n--; };
  out.push(bump(2000));
  Object.freeze(K);
  out.push(bump(20));
  const wide = () => { const o = {}; for (let i = 0; i < 40; i++) o["k" + i] = i; delete o.k7; o.k7 = 1; delete o.k9; return Object.keys(o).join("").length + o.k8 + o.k39 + ("k9" in o); };
  for (let i = 0; i < 20; i++) out[9] = wide();
  console.log(out.join());
}

// what is done ahead of a loop that only needs it at times
{
  const some = (a, o, n) => { let s = 0; for (let i = 0; i < n; i++) if (a[i & 3]) s += o.x.y; return s; };
  for (let k = 0; k < 60; k++) some([1, 0, 1, 0], { x: { y: 2 } }, 40);
  console.log(some([0, 0, 0, 0], null, 40), some([0, 0, 0, 0], { x: null }, 40), some([1, 1, 0, 0], { x: { y: 0.5 } }, 40));
  const scaled = (a, k, n) => { let s = 0; for (let i = -2; i < n; i++) if (i > 0) s += a[k * n + i] + (i + 8) % 4; return s; };
  const all = Array.from({ length: 400 }, (_, i) => i);
  for (let k = 0; k < 60; k++) scaled(all, k % 9, 20);
  console.log(scaled(all, 3, 20), scaled(all, 1e9, 1), scaled(all, -1, 3), scaled(all, 1e9, 3), scaled(all, 0, -1));
  const under = (k, n) => { let s = 0; for (let i = 0; i < n; i++) if (k >= 0 && k < 100) for (let j = 0; j < 3; j++) s += all[k * 4 + 1]; return s; };
  for (let k = 0; k < 60; k++) under(k, 20);
  console.log(under(99, 5), under(100, 5), under(-1, 5), under(2 ** 30, 5));
  const down = n => { let s = 0; for (let i = -1; i <= n; i++) { s += (i + 4) % 4; if (i === 5 && n === 7 && s < 100) (i = -9), (s += 100); } return s; };
  for (let k = 0; k < 60; k++) down(30);
  console.log(down(7), down(-1), down(-2));
}

// characters
{
  const kind = (s, i) => { const c = s[i]; return c === "a" ? 1 : c >= "0" && c <= "9" ? 2 : c === "ab" ? 3 : c == "\u20ac" ? 4 : c < "A" ? 5 : c === 7 ? 6 : c; };
  const picks = (s, i) => { switch (s[i]) { case "a": return 1; case "b": case "c": return 2; case "dd": return 3; case "e": return 4; case "f": return 5; case "a": return 6; case "z": return 7; case "0": return 8; case "1": return 9; default: return 0; } };
  const far = (s, i) => { switch (s.charAt(i)) { case "a": return 1; case "b": return 2; case "c": return 3; case "d": return 4; case "e": return 5; case "f": return 6; case "g": return 7; case "\u20ac": return 8; } return 0; };
  const same = (s, t, i) => (s[i] === t[i] ? 1 : 0) + (s[i] < t[i] ? 2 : 0) + s[i].charCodeAt(0) + String.fromCharCode(i + 65536 + 97).charCodeAt(0);
  const spells = (s, i) => s[i] + s.charCodeAt(i) + s[i];
  const out = [];
  for (const s of ["abcdefz019 AZ~", "abcdefz019 AZ~", "a\u20acb\u00e9z", ""]) {
    let all = "";
    for (let k = 0; k < 60; k++) for (let i = 0; i < s.length + (s.length < 9 ? 1 : 0); i++) all = (all + kind(s, i) + picks(s, i) + far(s, i) + (i < s.length ? same(s, "abzdeAz0199999", i) + spells(s, i) : "")).slice(-150);
    out.push(all);
  }
  const clamped = new Uint8ClampedArray(12);
  for (let k = 0; k < 300; k++) for (const [i, x] of [-1.5, -0, 0.5, 1.5, 2.5, 254.5, 255.5, 1e300, NaN, -Infinity, k / 2, 3].entries()) clamped[i] = x;
  console.log(out.join("|"), clamped.join(), [0, 1, "", "a", null, , NaN, {}, 0n, 2n].filter(Boolean).length);
}

// objects that are spread, and functions that end by calling themselves
{
  const bump = s => ({ ...s, n: s.n + 1 });
  const both = (a, b) => ({ z: 0, ...a, ...b, last: 1 });
  const rest = o => { const { a, b, ...others } = o; return others; };
  const twice = o => ({ a: 1, a: o.n, get g() { return 1; }, ...o });
  let state = { n: 0, l: [], u: "x" };
  for (let i = 0; i < 400; i++) state = bump(state), both(state, { n: 1, q: 2 }), rest({ a: 1, b: 2, c: i, d: 4 }), twice({ n: i });
  class P { #h = 1; n = 5; get m() { return 2; } }
  const hidden = Object.defineProperty({ n: 1, l: 2, u: 3 }, "l", { enumerable: false });
  const odd = [{ get n() { return 7; } }, new P(), hidden, { n: 1, [Symbol.for("s")]: 2 }, { 1: "one", n: 1 }, [1, 2], "ab", Object.freeze({ n: 0, l: [], u: "x" }), new Proxy({ n: 3 }, {})];
  console.log(JSON.stringify([state, odd.map(bump), both(null, undefined), both(state, state), odd.map(rest), twice({ n: 1, g: 9 }), Object.isFrozen(bump(odd[7]))]));
  const last = (function () {
    "use strict";
    function sum(n, acc) { if (n === 0) return acc; return sum(n - 1, acc + n); }
    const gcd = (a, b) => (b === 0 ? a : gcd(b, a % b));
    function fresh(n, seen) { var v; let w = v; v = n; if (n === 0) return seen; return fresh(n - 1, seen + (w === undefined ? 1 : 100)); }
    function keeps(n, all = []) { all.push(() => n); { let m = n; all.push(() => m); if (n > 0) return keeps(n - 1, all); } return all.map(f => f()).join(""); }
    function fewer(a, b) { return a > 2 ? fewer(a - 1) : a + "" + b; }
    function more(a) { return a > 2 ? more(a - 1, a, a) : a; }
    function apart({ a, b }, [c] = [1]) { return a > 0 ? apart({ a: a - 1, b: b + c }) : b; }
    let moved = function (n) { return n === 0 ? "old" : moved(n - 1); };
    const old = moved, o = { k: 2, down(n) { return n <= 0 ? this.k : this.down(n - 1); } };
    function Made(n) { if (n > 0) return Made(n - 1); return 5; }
    function inLoop(n) { for (let i = 0; i < 3; i++) { if (n > 0 && i === 1) return inLoop(n - 1); } return n; }
    function stays(n) { if (n === 0) return "w"; while (true) { return stays(n - 1); } }
    function ack(m, n) { return m === 0 ? n + 1 : n === 0 ? ack(m - 1, 1) : ack(m - 1, ack(m, n - 1)); }
    let all = "";
    for (let i = 0; i < 300; i++) all = [sum(i, 0), gcd(i * 7, 91), fresh(i % 9, 0), keeps(i % 4), fewer(5, 1), more(6), apart({ a: 4, b: 0 }, [5]), old(3), o.down(4), typeof new Made(2), inLoop(5), stays(300), ack(2, i % 5)].join();
    moved = n => "new" + n;
    const other = Object.create(o, { k: { value: 3 }, down: { value: n => "over" + n } });
    return [all, sum(300000, 0), sum(5, 0.5), sum(3, "x"), old(3), o.down.call(other, 2), ack(2, 2000)].join();
  })();
  console.log(last);
}

// one of a few callees
{
  let t = 0;
  const made = k => x => x + k, all = [x => x + 1, x => x * 2, function (x) { t++; return x - (this === undefined ? 1 : 3); }, made(5), made(7)];
  const through = (fs, n) => { let s = 0; for (let i = 0; i < n; i++) s = (s + fs[i % fs.length](i)) | 0; return s; };
  const tests = (fs, n) => { let s = 0; for (let i = 0; i < n; i++) if (fs[i % fs.length](i)) s++; return s; };
  const each = (n, f) => { let s = 0; for (let i = 0; i < n; i++) s += f(i); return s; };
  const out = [];
  for (let k = 0; k < 400; k++) out[0] = through(all, 200) + tests([x => x & 1, x => x > 9, x => null], 200) + each(100, all[k % 5]);
  out.push(through([...all, x => 0.5, Math.abs, Number, class { static f() {} }.f], 90), each(9, String), tests([Boolean, x => 0], 9), t);
  try { through([all[0], all[1], 5], 9); } catch (e) { out.push(e.name); }
  try { through([all[0], x => { throw x; }], 9); } catch (e) { out.push(e); }
  console.log(out.join());
}

{
  const table = { a: { x: "b", y: "c" }, b: { x: "c", y: "a" }, c: { x: "a", y: "b" } };
  let q = "a", trail = "";
  for (let i = 0; i < 900; i++) {
    q = table[q][i & 1 ? "x" : "y"];
    if (i === 500) table.b = { y: "c", x: "a" };
    if (i === 600) Object.defineProperty(table.c, "x", { get: () => "b" });
    if (i === 700) delete table.a.y, (Object.prototype.y = "b");
    if (i % 91 === 0) trail += q;
  }
  delete Object.prototype.y;
  class Node { constructor(k) { this.k = k; this.left = null; this.right = null; } }
  const root = new Node(500);
  const put = k => { for (let n = root; ; ) { const side = k < n.k ? "left" : "right"; if (n[side] === null) return void (n[side] = new Node(k)); n = n[side]; } };
  const walk = n => (n === null ? 0 : (walk(n.left) * 3 + n.k + walk(n.right)) % 9973);
  for (let i = 0; i < 700; i++) put((i * 7919) % 1000);
  const box = { w: 1, h: 2.5, d: "x" }, set = [];
  for (let i = 0; i < 600; i++) {
    const made = { p: { v: i }, q: { v: -i } }, one = made[i % 3 ? "p" : "q"];
    one.v++;
    box[i % 3 === 0 ? "w" : i % 3 === 1 ? "h" : "d"] += made.p.v + made.q.v;
    if (i === 300) Object.defineProperty(box, "h", { set: v => set.push(v), get: () => set.length });
    if (i === 450) Object.freeze(box);
  }
  const ops = { add: (a, b) => a + b, mul: (a, b) => (a * b) % 1013, neg: a => -a }, names = ["add", "mul", "neg", "add"];
  let r = 1;
  for (let i = 0; i < 900; i++) {
    r = ops[names[i & 3]](r, i);
    if (i === 400) ops.neg = Math.abs;
    if (i === 600) ops.add = function (a, b) { return this === ops ? a - b : NaN; };
  }
  const score = { A: 1, C: 20, G: 300 }, text = "ACGGCA".repeat(50) + "TACX";
  let points = 0;
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < text.length - (round < 3 ? 4 : 0); i++) points += score[text[i]] ?? 5000;
    if (round === 1) score.C = 7;
    if (round === 3) score.T = 9;
    if (round === 4) delete score.A;
  }
  for (let i = 0; i < 300; i++) points += ops[i < 200 ? "mul" : ["m", "ul"].join("")](i, 3);
  console.log("one of a few names", points, trail, walk(root), box.w, box.h, box.d.length, set.length, r);
}
{
  const sum = (s, from, to) => { let h = 0; for (let i = from; i < to; i++) h = (h * 31 + (s.charCodeAt(i) || 7)) | 0; return h; };
  const count = s => { let n = 0; for (let i = 0; i < s.length; i++) if (s[i] === "a" || s[i] > "w") n++; return n; };
  const long = "abcdefghijklmnopqrstuvwxyz".repeat(9), all = [];
  let grown = "";
  for (let i = 0; i < 400; i++) {
    grown += String.fromCharCode(97 + (i % 26));
    const s = i < 100 ? long : i < 200 ? long.slice(i - 90, i) : i < 300 ? grown : i < 350 ? long + "\u20ac" + i : i % 2 ? long.slice(30) : "x" + long;
    all.push(sum(s, 0, s.length) ^ count(s), i % 50 === 49 ? sum(s, -2, s.length + 2) : 0);
  }
  const part = long.slice(26, 130), seen = {};
  let h = 0;
  for (let i = 0; i < 3000; i++) {
    h = (h * 5 + part.charCodeAt(i % 104) + long.charCodeAt(i % 234)) | 0;
    if (i === 2000) seen[part] = 1;
  }
  console.log("units found ahead", all.reduce((a, b) => (a * 33 + b) | 0, 0), h, Object.keys(seen).length);
}
function holder() { const big = { n: 1 }, f = i => big.n + i; let s = 0; for (let i = 0; i < 30000; i++) s += f(i); mix(s); return new WeakRef(big); }
const held = holder();
often(i => { if (i % 4000 === 7) globalThis.gc?.(); return holder.length + i; });
show("what is let go");
const isOurs = () => !Object.keys(process.env).some(name => /^DOUGH_(LOAD|PROFILE)/.test(name));
setTimeout(() => { if (typeof Bun === "object") Bun.gc(true), console.log(held.deref() === undefined || !isOurs()); }, 0);
{
  const beyond = function (n) { let s = 0; for (let i = n; i < 5; ) s += arguments[i++] ?? 7; return s; }, rest = (n, ...more) => { let s = 0; for (let i = n; i < 4; i++) s += more[i] ?? 9; return s; };
  const mapped = Function("a", "b", "a = b; if (arguments.length > 2) arguments[1] = 5; return arguments[0] + b"), last = (n, ...more) => more[n + 2147483640] ?? 3;
  const make = (k, name) => { class In extends (k & 1 ? Array : Object) { static of = k; m() { return k; } } const o = { [name]: class {} }; return new In().m() + In.of + o[name].name.length; };
  class Base { constructor() { this.v = 1; } }
  class Other extends Base { constructor(k, r) { super(); return r; } }
  const results = [undefined, { v: 2 }, 5, null];
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    const n = i > 3000 && i % 9 === 0 ? -1 : 0;
    sum = (sum + beyond(n, i) + beyond(n, 1, 2, 3, 4, 5, 6) + rest(n, i) + rest(n, 1, 2, 3, 4, 5) + mapped(1, i) + mapped(1, 2, 3) + last(i & 7, 1) + make(i, i & 2 ? "ab" : Symbol("c"))) % 1000003;
    try { sum += new Other(i, results[i < 2000 ? i & 1 : i & 3]).v; } catch { sum += 3; }
    try { class Bad extends (i % 500 === 0 ? 5 : Base) {} sum += new Bad().v; } catch { sum += 4; }
    if (i === 3500) Object.prototype[3] = 11;
  }
  delete Object.prototype[3];
  console.log("arguments that are not there, classes that are made often", sum);
}
