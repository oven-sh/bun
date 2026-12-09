// lists that are known, Reflect.construct and apply in place, next() of maps and sets, stores under computed names
let h = 0; const mix = v => { const s = typeof v === "string" ? v : JSON.stringify(v) ?? String(v); for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0; };
const first = e => e.stack.split("\n").slice(1, 3).map(l => l.trim().replace(/ ?\(.*$/, "")).join("|");
function A(x, y) { this.x = x; this.y = y; this.n = arguments.length; this.t = new.target.name; if (x === 777) return { other: 1 }; if (x === 888) throw new Error("e"); if (x === 999) this.s = first(new Error("s")); }
function P(x, y) { this.x = x; this.y = y; if (x === 999) this.s = first(new Error("s")); if (typeof x === "string") this.z = x + y; }
function B() {} B.prototype.tag = "B"; class C { f = 1; constructor(x) { this.x = x; this.t = new.target.name; } } class E extends C { constructor(x) { super(x); this.e = 1; } }
const show = o => [Object.entries(o), o.tag, Object.getPrototypeOf(o) === B.prototype, o.constructor.name];
const ways = {
  two: i => Reflect.construct(A, [i, 2]), target: i => Reflect.construct(A, [i, 2], B), plain: i => Reflect.construct(P, [i, 2], B), none: i => Reflect.construct(P, [], B),
  four: i => Reflect.construct(A, [i, 2, 3, 4], B), five: i => Reflect.construct(A, [i, 2, 3, 4, 5], B), cls: i => Reflect.construct(C, [i], B), derived: i => Reflect.construct(E, [i], B),
  forClass: i => Reflect.construct(P, [i, 1], E), changed: i => { const l = [i, 2]; l[1] = 9; return Reflect.construct(A, l, B); }, pushed: i => { const l = [i]; l.push(5); return Reflect.construct(A, l, B); },
  cut: i => { const l = [i, 2]; l.length = 1; return Reflect.construct(A, l, B); }, alias: i => { const l = [i, 2], m = i & 1 ? l : [0, 0]; m[0] = -1; return Reflect.construct(A, l, B); },
  loop: i => { const l = [i, 0]; let r; for (let k = 0; k < 3; k++) { r = Reflect.construct(P, l, B); l[1] = k + 1; } return r; },
  args: i => (function () { return [Reflect.construct(A, arguments, B)][0]; })(i, 2, 3), strict: i => (function () { "use strict"; const r = Reflect.construct(A, arguments, B); return r; })(i),
  argsChanged: i => (function () { const a = arguments; a[0] = 5; return [Reflect.construct(A, a, B)][0]; })(i, 2), argsCut: i => (function () { const a = arguments; a.length = 1; return [Reflect.construct(A, a, B)][0]; })(i, 2),
  argsDeleted: i => (function () { const a = arguments; delete a[0]; return [Reflect.construct(A, a, B)][0]; })(i, 2), mapped: i => (function (p) { p = 3; return [Reflect.construct(A, arguments, B)][0]; })(i, 2),
  hole: i => Reflect.construct(A, [, i], B), spread: i => Reflect.construct(A, [...[i], 1], B), apply: i => { const o = {}; P.apply(o, [i, 3]); return o; }, applyChanged: i => { const o = {}, l = [i, 3]; l.reverse(); P.apply(o, l); return o; },
  kept: i => (function () { const a = arguments, o = {}; globalThis.kept = a; P.apply(o, a); return o; })(i, 4), applyClass: i => { try { return C.apply({}, [i]); } catch (e) { return { m: e.message }; } },
  arrow: i => { try { return Reflect.construct(P, [i], mix); } catch (e) { return { m: e.message }; } }, arrow2: i => { try { return Reflect.construct(mix, [i]); } catch (e) { return { m: e.message }; } },
};
for (const k in ways) { const f = ways[k]; for (let i = 0; i < 2600; i++) { const v = i === 2000 ? "s" : i === 2100 ? 1.5 : i === 2200 ? 777 : i === 2300 ? 888 : i === 2400 ? 999 : i; try { mix(show(f(v))); } catch (e) { mix(e.message + first(e)); }
  if (i === 2450) B.prototype = { tag: "new" + k, constructor: B }; } console.log(k, h); }
const m = new Map([[1, "a"], [2, "b"], [3, "c"]]), s = new Set([1, 2, 3]);
function steps(it, f) { const out = []; for (let r = it.next(); !r.done; r = it.next()) { out.push(r.value); if (f) f(out.length); } const last = it.next(); out.push(last.value, last.done, Object.keys(last)); return out; }
function one(it) { return it.next(); }
for (let i = 0; i < 3000; i++) { mix(steps(m.keys())); } for (let i = 0; i < 3000; i++) { mix(steps(i > 2500 ? m.values() : i > 2000 ? s.values() : m.keys())); }
for (let i = 0; i < 3000; i++) { const t = new Set([1, 2, 3, 4]); mix(steps(t[Symbol.iterator](), n => { if (i % 5 === 0 && n === 1) t.delete(2); if (i % 7 === 0 && n === 2) t.add(9); if (i % 11 === 0 && n === 2) t.clear(); })); }
for (let i = 0; i < 3000; i++) { const it = m.values(); mix([one(it), one(it), one(it), one(it), one(it)]); if (i === 2500) m.set(4, "d"); if (i === 2600) m.delete(1); }
for (let i = 0; i < 2000; i++) { const it = s.keys(), n = i > 1500 ? m.keys().next : it.next; try { mix(n.call(it)); } catch (e) { mix(e.message); } }
for (let i = 0; i < 2000; i++) mix(steps(i > 1500 ? m.entries() : s.values()));
const names = ["a", "b", "c", "d", "e", "f", "g", "h", "i"]; function put(o, k, v) { try { o[k] = v; } catch (e) { mix(e.message); } }
for (let i = 0; i < 4000; i++) { const o = i > 3500 ? Object.create({ set b(v) { mix("set" + v); } }) : i > 3000 && i % 3 === 0 ? Object.preventExtensions({ a: 0 }) : {}; for (let k = 0; k < 1 + (i % 9); k++) put(o, i % 50 === 0 ? names[k].repeat(1) + "" : names[k], k); mix(o);
  if (i === 2000) Object.defineProperty(Object.prototype, "c", { set(v) { mix("c" + v); }, configurable: true }); if (i === 2300) Object.defineProperty(Object.prototype, "c", { value: 1, writable: false, configurable: true }); if (i === 2600) delete Object.prototype.c; }
for (let i = 0; i < 3000; i++) { const l = ["a", "b".repeat(2), 1, "cc"], k = ["a", "bb", "c" + "c".repeat(1), "zz", 1][i % 5]; mix([l.indexOf(k), l.includes(k), ["x" + i, "a"].indexOf("x" + i)]); }
const gp = Object.getPrototypeOf.bind(), bound = Math.max.bind(null, 3); let g = gp; for (let i = 0; i < 3000; i++) { if (i === 2500) g = Object.keys.bind(); mix([g(A) === Function.prototype, bound(i), gp(i > 2800 ? 1 : {}) === Object.prototype]); }
console.log(h);
{
  const sum = (a, b, c) => a * 100 + b * 10 + c, made = function (a, b) { this.v = a * 10 + b; };
  let total = 0;
  for (let i = 0; i < 20000; i++) {
    const l = [1, 2, 3], m = [4, 5];
    l[i % 3] = i & 7;
    if (i & 1) m[0] = i & 3;
    total = (total * 31 + sum.apply(null, l) + Reflect.construct(made, m).v + sum(...l)) | 0;
  }
  console.log("stored into", total);
}
