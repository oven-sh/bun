// Objects that are alike for a long time, and then are not. The profile is only of the first part.
const out = [];
const say = (...a) => out.push(a.join(" "));
const late = n => n > 150;

function Point(x, y) { this.x = x; this.y = y; }
Point.prototype.sum = function () { return this.x + this.y; };
function Node(value, next) { this.value = value; this.next = next; }
class Shape { #id; constructor(id) { this.#id = id; this.name = "s" + id; } get id() { return this.#id; } area() { return 0; } static has(o) { return #id in o; } }
class Box extends Shape { constructor(id, w, h) { super(id); this.w = w; this.h = h; } area() { return this.w * this.h; } }
class Disc extends Shape { constructor(id, r) { super(id); this.r = r; } area() { return 3 * this.r * this.r; } }

function total(list) { let t = 0; for (let n = list; n !== null; n = n.next) t += n.value; return t; }
function areas(all) { let t = 0; for (const s of all) t += s.area() + s.id; return t; }
function move(p, dx) { p.x += dx; return p.sum(); }
function around(p, f) { const before = p.x; f(p); return before + ":" + p.x + ":" + p.y; }
function literal(a, b) { return { a, b }; }
function readBoth(o) { return o.a + o.b; }
function half(n) { const o = {}; o.first = n; if (n & 1) o.second = n + 1; return o; }
function escapes(n, keep) { return new (function Early() { this.one = n; keep(this); this.two = n + 1; })(); }
function Holder(p) { this.p = p; }
function through(h, f) { const p = h.p; f(); return p.x + p.sum(); }

const changes = [
  p => { p.x = 1.5; }, p => { p.x = "text"; }, p => { delete p.y; }, p => { p.z = 1; }, p => { Object.freeze(p); },
  p => { Object.defineProperty(p, "x", { get() { return 42; } }); }, p => { Object.setPrototypeOf(p, { sum() { return -1; } }); },
  p => { p.x = 2 ** 31; }, p => { p.y = null; }, p => { p[0] = 7; }, p => { Object.preventExtensions(p); }, p => { p.sum = () => 99; },
  p => { Object.create(p); }, p => { p.x = -0; }, p => { p.x = {}; }, p => { Object.assign(p, { x: 0.25, w: 1 }); },
];
const nothing = () => {};

for (let round = 0; round < (process.env.DOUGH_PROFILE ? 150 : 200); round++) {
  const change = late(round) ? changes[round % changes.length] : nothing;
  let list = null;
  for (let i = 0; i < 5; i++) list = new Node(late(round) && i === 3 && round % 3 === 0 ? 0.5 : i, list);
  if (late(round) && round % 5 === 0) list.next.next = { value: 10, next: null };
  if (late(round) && round % 7 === 0) list.next = undefined ?? null;
  const p = new Point(round, 1);
  const shapes = [new Box(1, 2, round), new Disc(2, 3), new Shape(3)];
  if (round === 170) Box.prototype.area = function () { return -this.w; };
  if (round === 180) Object.prototype.b = 5;
  if (round === 181) delete Object.prototype.b;
  if (round === 185) Object.defineProperty(Point.prototype, "y", { set(v) { this.hidden = v; }, get() { return 3; }, configurable: true });
  if (round === 190) delete Point.prototype.y;
  const o = literal(round, late(round) && round % 2 ? "b" : 2);
  const h = half(round);
  let seen = "";
  const e = escapes(round, x => { seen = JSON.stringify(x); if (late(round) && round % 4 === 0) x.other = 1; });
  const q = new Point(1, 2);
  const held = new Holder(late(round) && round % 6 === 0 ? { x: 5, sum() { return 1; } } : q);
  const line = [total(list), around(p, change), String(move(new Point(round, 2), 1)), areas(shapes), readBoth(o), JSON.stringify(h), h.second, seen,
    JSON.stringify(e), String(through(held, () => change(q))), Shape.has(shapes[0]), Shape.has(p), p instanceof Point, Object.keys(p).join(), "x" in p,
    JSON.stringify({ ...p }), Object.entries(shapes[0]).join("|"), String(readBoth({ a: 1 }))];
  let keys = "";
  for (const k in e) keys += k;
  if (round < 2 || late(round)) say(round, line.join(" "), keys);
}

const map = new Map(), weak = new WeakMap();
const keys = [];
for (let i = 0; i < 100; i++) { const k = new Point(i, i); keys.push(k); map.set(k, i); weak.set(k, i); }
for (const k of keys) if (k.x % 3 === 0 && !process.env.DOUGH_PROFILE) delete k.x;
say(keys.every((k, i) => map.get(k) === i && weak.get(k) === i), structuredClone(keys[1]).y, structuredClone(keys[3]).x);
console.log(out.join("\n"));

// Listing the properties of objects
{
  const make = i => ({ id: i, name: "n" + i, score: i / 4, on: i % 2 === 0, inner: { v: i } });
  const spread = o => ({ ...o });
  const more = o => ({ first: 0, ...o, last: 1 });
  const over = o => ({ id: -1, ...o, name: "x" });
  const rest = o => { const { id, score, ...others } = o; return others; };
  const assign = (t, s) => Object.assign(t, s);
  const fresh = s => Object.assign({}, s);
  const keys = o => Object.keys(o), values = o => Object.values(o), entries = o => Object.entries(o);
  const has = o => o.hasOwnProperty("name") + "," + Object.hasOwn(o, "zip");
  class Target { constructor() { this.id = 0; } }
  const all = o => JSON.stringify([spread(o), more(o), over(o), rest(o), assign(new Target(), o), fresh(o), keys(o), values(o), entries(o), has(o)]);
  let text = "";
  for (let i = 0; i < 300; i++) text = all(make(i));
  console.log(text);
  const odd = [
    { name: 1, id: 2 }, Object.assign(make(1), { zip: 3 }), Object.defineProperty(make(2), "name", { enumerable: false }), Object.freeze(make(3)),
    Object.defineProperty(make(4), "score", { get() { delete this.on; return 5; }, enumerable: true }), { 2: "b", 1: "a", name: 0 }, [1, 2], "ab",
    new Proxy(make(5), {}), Object.create(make(6), { hasOwnProperty: { value: Object.prototype.hasOwnProperty } }), Object.assign(make(7), { id: "text", score: null, inner: 7 }),
  ];
  const deleted = make(8);
  delete deleted.name;
  for (const o of [...odd, deleted]) console.log(all(o));
  const seen = [];
  Object.defineProperty(Target.prototype, "score", { set(v) { seen.push(v); delete current.on; }, configurable: true });
  var current = make(9);
  console.log(JSON.stringify(assign(new Target(), current)), seen.join());
  Object.defineProperty(Object.prototype, "name", { value: 1, writable: false, configurable: true });
  try { console.log(JSON.stringify(fresh(make(10)))); } catch (e) { console.log(e.constructor === TypeError); }
  console.log(JSON.stringify(spread(make(11))));
  delete Object.prototype.name;
  const original = Object.keys;
  Object.keys = () => "replaced";
  console.log(keys(make(12)));
  Object.keys = original;
  try { assign(Object.freeze(new Target()), make(13)); } catch (e) { console.log(e.constructor === TypeError); }
}

// Early returns, `instanceof` and `super`
{
  let calls = 0;
  function depth(t) { if (t === null) return 0; calls++; const a = depth(t.l), b = depth(t.r); for (let i = 0; i < 2; i++) calls += i; return 1 + (a > b ? a : b); }
  function counted(n, o) { if (n < 2) { o.leaves++; return n; } let s = 0; for (let i = 1; i < 3; i++) s += counted(n - i, o); return s; }
  function viaGetter(o, n) { if (o.done) return n; let s = 0; for (let i = 0; i < 2; i++) s += viaGetter({ done: n > 4 }, n + 1); return s; }
  const tree = d => (d === 0 ? null : { l: tree(d - 1), r: tree(d - 1) });
  const o = { leaves: 0 };
  console.log(depth(tree(9)), calls, counted(15, o), o.leaves, viaGetter({ done: false }, 0));
  let gets = 0;
  console.log(viaGetter({ get done() { gets++; return false; } }, 3), gets, counted(2.5, o), counted("3", o));
  try { depth({ l: undefined, r: null }); } catch (e) { console.log(e.constructor === TypeError, calls); }
  class A { constructor() { this.a = 1; } who() { return "A"; } static of() { return new this(); } }
  class B extends A { constructor() { super(); this.b = 2; } who() { return super.who() + "B"; } }
  class C { constructor() { this.c = 3; } who() { return "C"; } }
  class D extends C { constructor() { super(); this.d = 4; } }
  const things = [new A(), new B(), new C(), new D(), {}, { z: 1 }];
  const ask = () => things.map(t => +(t instanceof A) + "" + +(t instanceof C)).join() + things[1].who() + [A, B].map(k => Object.keys(k.of())).join("|");
  let said = "";
  for (let i = 0; i < 300; i++) said = ask();
  console.log(said);
  Object.setPrototypeOf(C.prototype, A.prototype);
  console.log(ask());
  Object.setPrototypeOf(B.prototype, C.prototype);
  console.log(ask());
  Object.setPrototypeOf(things[5], new Proxy({}, { getPrototypeOf: () => A.prototype }));
  console.log(ask());
  C.prototype.who = () => "changed";
  console.log(ask());
}

// Names that are known once a helper is part of its caller
{
  const get = (o, k) => o[k], put = (o, k, v) => { o[k] = v; }, has = (o, k) => k in o, own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const field = (o, k, v) => (k in o ? Object.defineProperty(o, k, { enumerable: true, configurable: true, writable: true, value: v }) : (o[k] = v));
  class P { constructor(i) { field(this, "px", i); field(this, "py", i + 1); } sum() { return this.px + this.py + this.px + this.py + this.px + this.py; } }
  const all = (o, i) => { try { put(o, "px", i); } catch {} return [get(o, "px"), get(o, "py"), has(o, "px"), has(o, "pz"), own(o, "py"), own(o, "pz"), own(o, "sum"), Reflect.get(o, "py"), o.sum?.()].join(); };
  const some = (a, b, i) => JSON.stringify({ i, ...(a && { a }), ...(b ? { b, c: i } : null), z: 0 });
  let text = "";
  for (let i = 0; i < 300; i++) text = all(new P(i), i) + some(i & 1, i & 2, i);
  console.log(text);
  const frozen = Object.freeze(new P(1)), more = Object.assign(new P(2), { pz: 3 }), less = new P(3), getter = Object.defineProperty(new P(4), "py", { get: () => "got" });
  delete less.py;
  for (const o of [frozen, more, less, getter, { py: 1 }, [], Object.create(new P(5)), new Proxy(new P(6), {})]) console.log(all(o, 7), all(o, "text"), all(o, 1.5));
  console.log(some("a", "b", 1), some(0, [1], 2), some({ x: 1 }, null, 3));
  Object.defineProperty(P.prototype, "px", { set(v) { this.hidden = v; }, get() { return "inherited"; }, configurable: true });
  console.log(JSON.stringify(new P(8)), all(new P(9), 1));
  console.log(JSON.stringify(Object.fromEntries([["a", 1], ["1", 2], ["a", 3], ["__proto__", 4]])), Object.prototype.toString.call(new P(1)));
  P.prototype[Symbol.toStringTag] = "Tagged";
  console.log(Object.prototype.toString.call(new P(1)));
}

{
  function scanner(text, early) {
    var pos = 0, limit, late;
    function at(i) { return text.charCodeAt(i); }
    const isDigit = c => c >= 48 && c <= 57;
    function peekLate() { return late === undefined ? -1 : late; }
    function number() { let n = 0; while (pos < limit && isDigit(at(pos))) n = n * 10 + at(pos++) - 48; return n; }
    function both(set) { const a = peekLate(); set(); return a + ":" + peekLate(); }
    function guarded(go) { let seen = ""; for (let i = 0; i < 2; i++) { try { seen += hole.length; } catch { seen += "!"; go(); } } return seen; }
    limit = text.length;
    function* rest() { yield; late = 7; yield; }
    const steps = rest();
    steps.next();
    const first = early ? guarded(() => {}) : "";
    const hole = "four";
    return { number, swap: other => other.number() + number(), first, again: () => guarded(() => {}), both: () => both(() => steps.next()) };
  }
  function* halves() {
    var kept;
    const read = poke => { const a = kept; poke(); return a + "," + kept; };
    yield read;
    kept = 5;
    yield read;
  }
  function changes(a) { function get() { return a; } const before = get(); arguments[0] = before + 1; return before + ":" + get(); }
  function twice(f) { function inner() { return 1; } const call = () => inner(); const x = call(); if (f) inner = f; return x + call(); }
  let text = "";
  for (let i = 0; i < 300; i++) {
    const a = scanner(String(i * 7), false), b = scanner(String(i + 1), i === 299);
    const h = halves(), read = h.next().value;
    text = [a.swap(b), b.first, b.again(), a.both(), read(() => (i === 299 ? h.next() : 0)), changes(i), twice(i === 299 ? () => 9 : null)].join();
  }
  console.log(text);
}
