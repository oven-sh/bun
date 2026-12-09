// What tells the shape of an object at one look has to follow all that can happen to it.
function run(name, all, rounds = 500) {
  let h = 0;
  for (let i = 0; i < rounds; i++) for (const f of all) { let v; try { v = f(i); } catch (e) { v = e.name; } for (const c of String(v)) h = (h * 31 + c.charCodeAt(0)) | 0; }
  console.log(name, h);
}
function P(x, y) { this.x = x; this.y = y; }
P.prototype.sum = function () { return this.x + this.y; };
class Q { constructor(x) { this.x = x; this.y = 2; this.z = 3; } sum() { return this.x * this.z; } }
class R extends Q { constructor(x) { super(x); this.w = 4; } sum() { return super.sum() + this.w; } }
const anew = text => new Function("P", "Q", "R", "return " + text)(P, Q, R);
const reader = () => anew("o => o.x + ':' + o.y"), writer = () => anew("(o, v) => { o.x = v; o.y = o.x; return o; }"), caller = () => anew("o => o.sum()");

const changes = [
  o => (o.more = 1), o => delete o.x, o => delete o.y, o => Object.setPrototypeOf(o, { x: "up", y: "above", sum: () => 7 }), o => Object.freeze(o), o => Object.seal(o),
  o => Object.preventExtensions(o), o => Object.defineProperty(o, "x", { get: () => "got" }), o => Object.defineProperty(o, "y", { writable: false }),
  o => Object.defineProperty(o, "x", { enumerable: false }), o => { for (let k = 0; k < 40; k++) o["k" + k] = k; }, o => { for (let k = 0; k < 300; k++) o["m" + k] = k; },
  o => (o[0] = 1), o => Object.assign(o, { a: 1, b: 2, c: 3, d: 4, e: 5 }), o => { delete o.y; o.y = "again"; }, o => { delete o.x; o.x = "last"; }, o => Object.create(o), o => (o.sum = () => 9),
  o => Reflect.set(o, "n", 1), o => (o[Symbol.toPrimitive] = () => 1), o => (o.__proto__ = null),
];
run("an object changes", changes.flatMap(change => [() => new P(1, 2), () => ({ x: 1, y: 2, sum() { return 0; } }), () => new R(5)].map(make => {
  const [read, write, call, old] = [reader(), writer(), caller(), make()];
  return i => {
    const o = i % 7 === 0 ? old : make();
    const before = read(o);
    if (i > 350 && i % 5 === 0) change(o);
    return before + read(o) + read(write(o, i)) + Object.keys(o).length + call(o);
  };
})));

const strangers = [null, undefined, 0, 1, -1, 0.5, -0, NaN, Infinity, 1e300, 5e-324, true, false, "", "text", 10n, Symbol.iterator, [], [1], () => 1, new Map(), new Date(0), /x/, new Proxy({ x: 1 }, {}),
  new Error("x"), new Uint8Array(1), Object(1), (function () { return arguments; })(1), Object.create(null), globalThis, Math, new (class extends Array { x = 1; y = 2; })(), new (class extends Map { x = 3; y = 4; })()];
run("something else comes", strangers.flatMap(it => {
  const [read, write, call] = [reader(), writer(), caller()];
  const orNull = anew("o => (o == null ? 'none' : o.x)"), ifAny = anew("o => (o ? o.y : 'no')"), two = anew("o => o.x"), three = anew("o => o.sum()");
  const some = i => (i % 3 === 0 ? new P(i, 1) : i % 3 === 1 ? new Q(i) : new R(i)), late = (i, usual) => (i > 400 && i % 9 === 0 ? it : usual);
  return [i => read(late(i, new P(i, 2))), i => typeof write(late(i, new P(i, 2)), i), i => call(late(i, new P(i, 2))), i => orNull(late(i, i & 1 ? null : new P(i, 2))),
    i => ifAny(late(i, i & 1 ? undefined : new P(i, 2))), i => String(two(late(i, some(i)))), i => three(late(i, some(i)))];
}));

const nest = () => ({ x: 1, in: new P(2, 3) }), places = ["this", "a", "b", "c", "d", "a.in", "b.in", "c.in", "d.in", "this.in"];
run("in any register", places.flatMap((place, k) => [null, undefined, 7, -7, 0.5, true].map(it => {
  const f = anew(`function (a, b, c, d) { const e = this.x + a.x + b.x + c.x + d.x, p = a.in, q = b.in, r = c.in, s = d.in, t = this.in; return [e + p.x + q.x + r.x + s.x + t.x, a, b, c, d, p, q, r, s, t].length + e + t.y; }`);
  const strict = anew(`function (a, b, c, d) { "use strict"; return d.x + c.x + b.x + a.x + this.x + this.in.x + d.in.x + c.in.x + b.in.x + a.in.x; }`);
  return i => {
    const all = [nest(), nest(), nest(), nest(), nest()];
    if (i > 450 && k < 5) all[k] = it;
    else if (i > 450) all[(k - 4) % 5].in = it;
    let got;
    try { got = strict.call(...all); } catch (e) { got = e.name; }
    return got + ":" + f.call(...all);
  };
})));

const made = [
  i => JSON.parse(`{"x":${i},"y":2}`), i => ({ ...{ x: i, y: 2 } }), i => Object.assign({}, { x: i, y: 2 }), i => Object.fromEntries([["x", i], ["y", 2]]), i => structuredClone({ x: i, y: 2 }),
  i => { const o = {}; o.x = i; o.y = 2; return o; }, i => { const o = {}; for (const k of ["x", "y"]) o[k] = i; return o; }, i => { const { a, ...o } = { a: 0, x: i, y: 2 }; return o; }, i => Reflect.construct(P, [i, 2]),
  i => { const o = Object.create(P.prototype); P.call(o, i, 2); return o; }, i => new (P.bind(null, i))(2),
];
run("wherever it has been made", [...made.map(make => { const read = reader(); return i => read(make(i)); }), (read => i => read(made[i % made.length](i)))(reader())]);

const wide = n => anew(`function (v) { ${Array.from({ length: n }, (_, k) => `this.f${k} = v + ${k};`).join("")} }`);
run("any number of properties", [0, 1, 2, 3, 4, 5, 7, 8, 9, 15, 16, 17, 30, 31, 32, 33, 40, 64, 65, 127, 128, 129].map(n => {
  const [C, last, set] = [wide(n), anew(`o => o.f0 + ":" + o.f${n - 1 < 0 ? 0 : n - 1}`), anew(`(o, v) => { o.f${n >> 1} = v; o.f${n - 1 < 0 ? 0 : n - 1} = o; o.f0 = null; return o; }`)];
  const first = [new C(1), new C(2)];
  return i => last(i % 11 === 0 ? first[i & 1] : new C(i)) + typeof last(set(new C(i), i));
}));

const small = Array.from({ length: 30 }, (_, k) => { const o = new (function Small() { this.a = 1; })(); return o; });
run("within and elsewhere", [
  (() => { function G() { this.a = 1; } const old = Array.from({ length: 5 }, () => new G()), grow = o => { o.b = 1; o.c = 2; o.d = 3; o.e = 4; o.f = 5; o.g = o.f + 1; return o; }, get = o => o.a + o.g;
    old.forEach(grow); return i => get(i > 300 || i < 20 ? grow(new G()) : old[i % 5]) + get(old[i % 5]); })(),
  (() => { function G() { this.a = 1; } const all = Array.from({ length: 600 }, () => new G()), get = o => o.a + (o.z ?? 0); return i => { const o = all[i], a = get(o); o.v = o.w = o.x = o.y = 1; o.z = i; return a + get(o); }; })(),
  i => small[i % 30].a,
]);

const kinds = Array.from({ length: 2300 }, (_, k) => [anew(`v => ({ p${k}: v, q: 1 })`), anew(`o => { let s = 0; for (let n = 0; n < 40; n++) s += o.p${k} + o.q; return s; }`)]);
run("more shapes than there are numbers", [i => { let s = 0; for (const [make, use] of kinds) s += use(make(i)); return s; }], 12);

const kept = Array.from({ length: 3000 }, (_, k) => ({ next: null, other: null, n: k, flag: false }));
function relink(o, i) { const it = { next: o.next, other: o, n: i, flag: true }; o.other = o.next; o.n++; o.flag = !o.flag; o.next = it; it.flag = null; }
function count(o) { let n = 0; for (let at = o.next; at !== null && n < 50; at = at.next) n += at.other === o ? 1 : 1000; return n; }
function counter() { let last = null, n = 0; return v => { n++; last = { v, last: n % 8 === 0 ? null : last }; n += 2; return n + (last.last === null ? 0 : last.last.v); }; }
const counters = kept.slice(0, 200).map(counter);
function sweep(o, upTo) { for (let k = 0; k < upTo; k++) { o.n = k; o.other = kept[k]; o.flag = k > 3; } return o.other.n; }
run("several stores to what is old", [
  i => { for (const o of kept) { relink(o, i); if (i % 20 === 19) o.next.next = null; } return count(kept[i]) + count(kept[2999 - i]); },
  i => counters.reduce((s, f) => s + f(i), 0),
  i => sweep(kept[i + 1000], 1 + (i & 15)),
  i => [-1, 0, 2147483647, -2147483648, 0.5][i % 5] + kept[i].n + ((kept[i].n & 4) !== 0 ? "x" : "y") + ((kept[i].n & 3) === 0),
], 150);
