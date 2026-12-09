// Classes that extend what makes its object itself, and fields, numbers and calls of Math around them.
const out = [];
const attempt = f => { try { return f(); } catch (e) { return e.name; } };
const often = (name, f, ...odd) => { let s = 0; const mix = v => { for (const c of String(v)) s = (s * 31 + c.charCodeAt(0)) | 0; };
  for (let i = 0; i < 4000; i++) mix(attempt(() => f(i))); for (const i of odd) mix(attempt(() => f(i))); for (let i = 0; i < 300; i++) mix(attempt(() => f(i))); out.push(name + " " + s); };
const ODD = [-1, 1.5, "3", "x", null, undefined, 2 ** 32, 40, 5000, {}, -0, NaN];

const mixin = Base => class Middle extends Base { static of2(n) { return new this(n); } size() { return this.length ?? -1; } };
class Rows extends mixin(Array) { constructor(n, m) { if (m === "plain") return new Array(n); super(n); this.n = n; for (let i = 0; i < n && i < 9; i++) this[i] = i; } }
class Plain extends mixin(Object) { constructor(n) { super(); this.n = n; } }
class Bare extends Array {}
class Fields extends mixin(Array) { a = 1; b = this.length; }
class Late extends Rows { constructor(n) { const before = n + 1; super(n); this.late = before; } }
const told = o => [o.constructor.name, o.length, o.n, Object.keys(o).length, o instanceof Array, Array.isArray(o), o.size?.()].join();
often("rows", i => told(new Rows(typeof i === "number" && i > 0 && i < 4000 && i % 1 === 0 ? i % 7 : i)), ...ODD);
often("returns", i => told(new Rows(3, i % 5 === 0 ? "plain" : 0)));
often("plain", i => told(new Plain(i)), ...ODD);
often("both", i => told((i & 1 ? Rows : Plain).of2(i % 5)));
often("bare", i => told(new Bare(i % 4)) + told(new Bare(1, 2)) + told(new Bare()) + told(new Bare("a")));
often("fields", i => { const o = new Fields(i % 3); return told(o) + o.a + o.b; });
often("late", i => told(new Late(i % 6)));
often("target", i => told(Reflect.construct(Rows, [i % 3], i > 3900 ? Plain : i & 1 ? Late : Rows)));
often("twice", i => new (class extends Array { constructor() { super(1); if (i === 3999) super(2); } })().length);
class Never extends Array { constructor(n) { if (n % 1000 !== 999) super(n & 3); } }
often("never", i => new Never(i).length);
class Odd extends Array { constructor(n) { super(1); if (n % 1000 === 7) return 5; if (n % 1000 === 8) return { length: 9 }; } }
often("odd", i => new Odd(i).length);
class Moves extends Array { constructor(n) { super(n); } }
often("moves", i => { if (i === 3000) Object.setPrototypeOf(Moves, Map); if (i === 3500) Object.setPrototypeOf(Moves, Array); return Object.prototype.toString.call(new Moves(i === 3000 ? 1 : 2)); });
class Inherits extends Array {}
often("inherits", i => { if (i === 3000) Inherits.prototype[1] = "x"; return new Inherits(3)[1]; });
function Old(n) { return Reflect.construct(Array, [n], new.target); }
Object.setPrototypeOf(Old, Array);
class OnOld extends Old { constructor(n) { super(n); this.k = 1; } }
often("old", i => told(new OnOld(i % 3)));
for (const Base of [Map, Set, Error, Promise, Date, RegExp, Uint8Array, Function]) {
  class Sub extends Base { constructor(a) { super(a); this.tag = 1; } }
  class SubSub extends Sub {}
  const given = Base === Promise ? () => {} : Base === Map || Base === Set ? [] : Base === Function ? "" : 3;
  often(Base.name, i => { const o = new (i & 1 ? Sub : SubSub)(i === 3990 ? Symbol() : given); return o.tag + Object.prototype.toString.call(o) + (o instanceof Base) + o.constructor.name; });
}
class Traced extends Array { constructor(n) { super(n); this.where = new Error().stack.split("\n").slice(1, 3).map(l => l.trim().split(" (")[0]).join(); } }
function makes(i) { return new Traced(i & 1).where; }
often("trace", makes);

function P(x, y) { this.x = x; this.y = y; }
function moved(p, q, by) { p.x += q.x * by; p.y -= q.y * by; return p.x * p.y + q.x / 3; }
often("fields as doubles", i => moved(new P(typeof i === "number" ? i / 7 : i, 0.5), new P(0.25, i), 1.5), ...ODD);
often("changed between", i => { const p = new P(i + 0.5, 1.5); const a = p.x; if (i === 3999) p.x = "s"; return a * p.y + p.x; });
often("getter between", i => { const p = new P(i + 0.5, 1.5), q = { get v() { p.x = i > 3990 ? null : 2.5; return 0.5; } }; return p.x * q.v + p.x; });
function many(o) { let s = 0; for (let k = 0; k < 5; k++) { s += o.a + o.w; o.b = s; o.x = k; s += o.b * o.c + o.x; o.v = o.a + 1; o.a = o.v; } return s; }
often("names", i => { const o = { a: i / 2 }; for (const n of "bcdefghijklmnopqrstuvwxyz") o[n] = i / 4; return many(o); });

const NUMBERS = [0, -0, 0.3, -0.3, 0.5, -0.5, 0.49999999999999994, -0.5000000000000001, 1.5, -1.5, 2.5, -2.5, 2 ** 31, -(2 ** 31) - 0.5, 2 ** 52 + 1, 4503599627370495.5, -4503599627370495.5, 1e300, Infinity, -Infinity, NaN];
often("round", i => { const x = NUMBERS[i % NUMBERS.length] * 1.0, r = Math.round(x); return Object.is(r, -0) ? "-0" : r; });
often("round small", i => Math.round(i / 3) + Math.round(-i / 4 - 1));
function around(x) { const a = x * 2, b = x + 3, c = x / 5, d = x - 7, e = x * x, f = a + b, g = c - d, h = e + 1, k = (x * 9) | 0, m = k + 1;
  const s = Math.sin(a) + Math.exp(-c) * Math.atan2(b, d) + Math.pow(h, 0.3) + (e % 0.7); return (s + a + b + c + d + e + f + g + h + k + m).toPrecision(11); }
often("around calls", i => around(i / 9));
const doubles = new Float64Array(8), bits = new BigUint64Array(doubles.buffer);
bits.set([0xfffe000000001234n, 0xffff000000000008n, 0x7ff8000000000001n, 0xfff8000000000000n, 0x7ff0000000000001n, 0xfffc000000000005n]);
often("no numbers", i => { const all = [doubles[i & 7], doubles[1], -doubles[i & 3], doubles[i & 7] + 1]; return all.map(x => typeof x + x).join(); });
function halves(n) { let s = 0; for (let size = 1; size <= n; size += 1) { const half = size / 2, quarter = size * 0.25; for (let j = 0; j < half; j++) s += j + half + quarter; } return s; }
often("halves", i => halves(i % 9));
often("shifts", i => { const x = Math.imul(i, 0x9e3779b1), n = i % 70 - 3; return [x << n, x >> n, x >>> n, Math.clz32(x >>> n), (x << n) | (x >>> (32 - n))].join(); });
often("joined", i => { const parts = Array.from({ length: 33 + (i & 31) }, (_, k) => "abc"[k % 3]); if (i % 5 === 0) parts[3] = "", parts[40 % parts.length] = "xy"; if (i % 7 === 0) parts[1] = "Ā"; return parts.join(""); });
console.log(out.join("\n"));
