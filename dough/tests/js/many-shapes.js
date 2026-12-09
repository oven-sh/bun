// The same place, objects of several shapes
const show = f => { try { return JSON.stringify(f()) ?? "undefined"; } catch (e) { return e.name + ": " + e.message; } };
const many = (n, f) => { let last; for (let i = 0; i < n; i++) last = f(i); return last; };
const shapes = n => Array.from({ length: n }, (_, k) => i => ({ ["k" + k]: k, a: i, b: 2 }));

// Spread, and what follows it
const odd = [() => null, () => undefined, () => 5, () => "xy", () => [1, 2], () => new Proxy({ p: 1 }, {}), () => ({ get g() { return 7; } }), () => ({ z: 0, a: 1 }), () => Object.create({ up: 1 }, { h: { value: 1 }, e: { value: 2, enumerable: true } }),
  () => ({ [Symbol.iterator]: 1, 2: "two", 1: "one" }), () => Object.fromEntries(Array.from({ length: 70 }, (_, i) => ["w" + i, i])), () => { const d = { a: 1, b: 2, c: 3 }; delete d.a; return d; }, () => Object.freeze({ f: 1 }), () => function f() {}, () => new Error("e"), () => ({ get bad() { throw new Error("bad"); } })];
for (const n of [1, 2, 4, 7]) {
  const copy = new Function("o", "return { ...o } // " + n), add = new Function("o", "z", "return { ...o, z, a: z } // " + n), two = new Function("o", "p", "return { ...o, ...p } // " + n), all = shapes(n);
  console.log(show(() => many(5000, i => [copy(all[i % n](i)), add(all[i % n](i), i), two(all[i % n](i), all[(i + 1) % n](1))])));
  for (let round = 0; round < 2; round++) {
    console.log(odd.map(make => [copy, o => add(o, 1), o => two(o, o)].map(f => show(() => { const r = f(make()); r.late = 1; return [r, Reflect.ownKeys(r).length, Object.isExtensible(r)]; }).slice(0, 90)).join()).join("|"));
    many(4000, i => show(() => [copy(odd[i % odd.length]()), add(odd[i % odd.length](), 1)].length));
  }
}

// Fields of a base
class Same { constructor(o) { return o; } }
for (const n of [1, 2, 4, 7]) {
  const Base = new Function("return class { a = 1; b = this.a + 1; constructor(x, y) { this.x = x; this.y = y; } } // " + n)();
  const subs = Array.from({ length: n }, (_, k) => new Function("B", `return class extends B { a = ${k}; c${k} = 3; } // ${n}`)(Base));
  console.log(show(() => many(6000, i => new subs[i % n](i))), show(() => many(3000, i => [new subs[i % n](), new subs[i % n](1, 2), new subs[0](1, 2, 3, 4, 5)])));
  class Further extends subs[0] { d = 4; }
  console.log(show(() => many(3000, i => [new Further(i), Reflect.construct(subs[0], [1], Further) instanceof Further, Reflect.construct(subs[0], [1], Object)])));
  const Stamp = new Function("S", "return class extends S { length = 1; name = 2; a = 3; 0 = 4; } // " + n)(Same), all = shapes(n);
  console.log(show(() => many(5000, i => new Stamp(all[i % n](i)))));
  const others = [() => [], () => [1, 2], () => function () {}, () => Object.freeze({}), () => Object.preventExtensions({ length: 0, name: 0, a: 0, 0: 0 }), () => new Proxy({}, { defineProperty: (t, k, d) => Reflect.defineProperty(t, k, { ...d, value: "p" }) }), () => new Uint8Array(1), () => ({ set a(v) { throw 1; } }), () => Object.defineProperty({}, "a", { value: 0 }), () => Object.create({ set name(v) { throw 2; } })];
  for (let round = 0; round < 2; round++) {
    console.log(others.map(make => show(() => Object.getOwnPropertyDescriptors(new Stamp(make()))).slice(0, 150)).join("|"));
    many(3000, i => show(() => void new Stamp(others[i % others.length]())));
  }
}

// Keys that are only counted or gone over
for (const n of [2, 5]) {
  const count = new Function("o", "return Object.keys(o).length // " + n), walk = new Function("o", "f", "let s = ''; for (const k of Object.keys(o)) s += k + f(o, k); return s // " + n), keep = new Function("o", "const k = Object.keys(o); return k.length, k.push('x'), k // " + n), all = shapes(n);
  console.log(show(() => many(5000, i => [count(all[i % n](i)), walk(all[i % n](i), (o, k) => o[k]), keep(all[i % n](i)), walk(all[i % n](i), (o, k) => delete o.b), walk(all[i % n](i), (o, k) => (o[k + k] = 1))])));
  const dict = { a: 1, b: 2, c: 3 };
  delete dict.a;
  console.log(show(() => many(3000, i => { if (i % 500 === 0) dict["n" + i] = i; if (i % 700 === 0) delete dict["n" + (i - 200)]; return [count(dict), walk(dict, () => "")]; })));
  console.log(odd.slice(2).map(make => show(() => [count(make()), walk(make(), () => "")]).slice(0, 40)).join("|"));
  const values = Array.prototype[Symbol.iterator];
  Array.prototype[Symbol.iterator] = function () { this.push("pushed"); return values.call(this); };
  const seen = walk(all[0](1), () => "") + walk(all[0](1), () => "");
  Array.prototype[Symbol.iterator] = values;
  console.log(seen, count(all[0](1)), walk(all[0](1), () => ""));
}

// instanceof with what comes
function Old() {}
class A {} class B extends A {} class C {} class Picky { static [Symbol.hasInstance](v) { return v === 1; } }
const isOf = (v, c) => v instanceof c, kinds = [A, B, C, Old], made = kinds.map(K => new K());
console.log(many(6000, i => isOf(made[i & 3], kinds[(i >> 2) & 3]) + "" + isOf(i, kinds[i & 3])));
const table = () => [...made, 1, null, new Proxy(made[1], {}), Object.create(null), [], A].map(v => [...kinds, Picky, A.bind(), Object, Array, () => 1, {}, 1].map(c => show(() => +isOf(v, c)).slice(0, 9)).join("")).join("|");
console.log(table());
many(4000, i => isOf(made[i & 3], kinds[(i >> 2) & 3]));
Old.prototype = A.prototype, Object.setPrototypeOf(made[2], B.prototype), Object.defineProperty(C, Symbol.hasInstance, { value: () => true });
console.log(table());

// super in static methods
class Up { static s() { return "s" + this.name; } static get g() { return "g" + this.name; } static d = "d"; }
class Down extends Up { static t() { return super.s() + super.g + super.d + super.name + super.none; } }
function Plain() {}
Plain.s = function () { return "plain"; };
class FromPlain extends Plain { static t() { return super.s() + super.length + super.name; } }
console.log(many(5000, () => Down.t() + FromPlain.t()));
Up.s = () => "other", Up.d = "e", Up.none = "some", delete Plain.s, (Function.prototype.s = () => "above");
console.log(many(3000, () => Down.t() + FromPlain.t()));
delete Function.prototype.s, Object.setPrototypeOf(Down, { s: () => "moved" });
console.log(many(3000, () => Down.t() + show(() => FromPlain.t())));

// Symbols, in, iterators and setters
(function (sym, other) {
  for (const n of [1, 2, 3, 6]) {
    const log = [];
    class Top { set v(x) { log[0] = x; } m() {} [Symbol.iterator]() { let i = 0; return { next: () => ({ done: i > 1, value: i++ }) }; } }
    const subs = Array.from({ length: n }, (_, k) => class extends Top { ["f" + k] = 1; }), objs = subs.map(S => new S());
    const put = new Function("sym", "return (o, v) => { o[sym] = v; } // " + n)(sym), putAny = new Function("o", "k", "v", "'use strict'; o[k] = v // " + n), has = new Function("o", "return ('m' in o) + 2 * ('f0' in o) + 4 * ('no' in o) // " + n);
    const sum = new Function("o", "let s = 0; for (const x of o) s += x + 1; return s // " + n), set = new Function("o", "v", "'use strict'; o.v = v // " + n);
    const all = (o, i) => [show(() => put(o, i)), show(() => putAny(o, sym, i)), show(() => has(o)), show(() => sum(o)), show(() => set(o, i)), o?.[sym], log[0], Object.hasOwn(o ?? {}, "v")].join();
    console.log(many(5000, i => all(i & 1 ? objs[i % n] : new subs[i % n](), i)));
    const strangers = () => [{}, { v: 1, m: 1 }, [5], Object.freeze(new subs[0]()), new Proxy(objs[0], {}), null, { get v() { return 1; } }, { [Symbol.iterator]: function* () { yield 9; } }, Object.create({ set [sym](x) { log[0] = "sym"; } }), new (class extends Top { set v(x) { log[0] = "own"; } })()];
    console.log(strangers().map(all).join("|"), show(() => putAny({}, other, 1)));
    Top.prototype.no = 1, delete Top.prototype.m, Object.defineProperty(Top.prototype, "v", { set(x) { log[0] = -x; } }), (Top.prototype[Symbol.iterator] = function* () { yield 40; });
    console.log(many(3000, i => all(objs[i % n], i)), strangers().map(all).join("|"));
  }
})(Symbol("a"), Symbol("b"));

// new with one of a few
for (const n of [2, 3, 5, 9]) {
  const Root = new Function("return class { r = 1; constructor(x) { this.x = x; this.bound = this.m.bind(this); } m() { return this.x; } copy() { return new this.constructor(this.x + 1); } static make(x) { return new this(x); } } // " + n)();
  const subs = Array.from({ length: n }, (_, k) => new Function("B", k % 3 === 2 ? `return function F${k}(x) { this.x = x; if (x === 7) return [x]; } // ${n}` : `return class S${k} extends B { k = ${k}; } // ${n}`)(Root));
  const make = new Function("C", "x", "return new C(x) // " + n), pick = new Function("all", "i", "return new all[i % all.length](i & 15) // " + n), classes = subs.filter(C => C.make);
  console.log(show(() => many(9000, i => [make(subs[i % n], i & 15), pick(subs, i), classes[i % classes.length].make(i).copy().copy()].map(o => [o, o.constructor.name, o.bound?.()]))));
  console.log([Date, Array, () => 1, class { constructor() { throw new Error("no"); } }, subs[0].bind(null, 5), new Proxy(subs[0], {}), 1, null, function* () {}].map(C => show(() => [make(C, 0), pick([C], 0)])).join("|"));
  subs[0].prototype.constructor = subs[1], (subs[n - 1].prototype = { other: 1 }), Object.setPrototypeOf(subs[1], class { constructor() { this.moved = true; } });
  console.log(show(() => many(3000, i => [make(subs[i % n], i & 15), pick(subs, i), new subs[0](1).copy()])));
}

// A class that is made more than once
const factory = (v, Up = Object) => class extends Up { #v = v; w = v + 1; #m() { return this.#v; } get #g() { return -this.#v; } all() { return this.#m() + this.#g * 2 + this.w + (super.all?.() ?? 0); } static has(o) { return #v in o; } };
const madeTwice = [1, 2, 3].map(v => factory(v)), stacked = factory(10, factory(20, madeTwice[0]));
console.log(many(9000, i => [new madeTwice[i % 3]().all(), new stacked().all(), madeTwice.map(C => C.has(new madeTwice[i % 3]())), madeTwice[0].has(new stacked()), show(() => madeTwice[0].prototype.all.call(new madeTwice[1]()))].join()));
const noFields = v => (v ? class { a = v; } : class {});
console.log(show(() => many(4000, i => new (noFields(i & 1))())));

// More than four that differ
for (const n of [5, 6, 8, 9, 12]) {
  const all = Array.from({ length: n }, (_, k) => new Function(`return class { k = ${k}; m(a) { return a + ${k}; } get g() { return this.k * 2 + ${k}; } } // ${n}`)()), objs = all.map(C => new C());
  const use = new Function("o", "a", "return o.m(a) + o.g // " + n), loop = new Function("objs", "use", "let s = 0; for (let i = 0; i < 20000; i++) s += use(objs[i % objs.length], i & 3); return s // " + n);
  const strangers = [{ m: () => 1, g: 2 }, Object.assign(new all[0](), { m: () => 100 }), Object.create(objs[1]), new Proxy(objs[2], {}), [], 1, null];
  console.log(loop(objs, use), loop(objs, use), loop(objs, use), strangers.map(o => show(() => use(o, 1))).join("|"));
  all[0].prototype.m = () => -1, Object.defineProperty(all[n - 1].prototype, "g", { value: 1000 }), delete all[1].prototype.g, Object.setPrototypeOf(objs[2], all[3].prototype);
  Object.prototype.g = 5;
  console.log(loop(objs, use), loop([...objs, strangers[0], strangers[1]], use));
  delete Object.prototype.g;
}

// What is kept may be replaced
let Kept = A;
const box = { K: A }, boxes = [box, { K: B }], list = [A], tests = (v, b) => "" + +(v instanceof Kept) + +(v instanceof b.K) + +(v instanceof list[0]);
Kept = B, Kept = A;
console.log(many(5000, i => tests(made[i & 3], box)));
Kept = Old, box.K = Picky, list[0] = Object;
console.log(many(3000, i => tests(made[i & 3], boxes[i & 1])), tests(1, box), show(() => tests(1, { K: 1 })));
const bindIt = (o, v) => o.f.bind(v), lastOf = s => String.prototype.at.call(s, -1);
console.log(many(4000, i => bindIt(i & 1 ? { f() { return this; } } : { a: 1, f() { return 2; } }, i)() + lastOf("ab" + i)), show(() => bindIt({ f: Math.abs }, 1)(-2)), show(() => bindIt({ f: 1 }, 1)), lastOf(12));
const isOfAgain = (v, c) => v instanceof c;
many(3000, i => isOfAgain(made[i & 1], kinds[i & 1]));
console.log(isOfAgain(1, Picky), isOfAgain(2, Picky), isOfAgain(1, class extends Picky {}), isOfAgain(1, A));

// One thing for many to inherit
for (const n of [5, 7, 20]) {
  const log = [];
  const Top = new Function("log", `return class { m(a) { return a + 1; } get g() { return this.k; } set s(v) { log[0] = v + this.k; } } // ${n}`)(log), Middle = class extends Top {};
  const all = Array.from({ length: n }, (_, k) => class extends (k & 1 ? Middle : Top) { k = k; ["p" + k] = 1; }), objs = all.map(C => new C());
  const use = new Function("log", "o", "a", "'use strict'; o.s = a; return o.m(a) + o.g + log[0] + (o.none === undefined ? 0 : 1000) + (o.maybe?.() ?? 0) // " + n).bind(null, log);
  const loop = new Function("objs", "use", "let s = 0; for (let i = 0; i < 12000; i++) s += use(objs[i % objs.length], i & 3); return s // " + n), twice = list => loop(list, use) + " " + loop(list, use);
  const wide = Object.assign(new all[0](), Object.fromEntries(Array.from({ length: 40 }, (_, i) => ["w" + i, i]))), dict = new all[1]();
  delete dict.p1, (dict.x = 1), delete dict.k, (dict.k = 1), Object.create(dict);
  const strangers = [wide, dict, Object.assign(new all[0](), { m: () => 100, none: 1 }), Object.defineProperty(new all[0](), "s", { value: 1, writable: true }), Object.create(objs[1]), Object.create(new Proxy(objs[2], { get: (t, k) => (k === "none" ? 1 : t[k]) })), new Proxy(objs[2], {}), Object.freeze(new all[2]()), { m: Top.prototype.m, g: 1, s: 1 }, [], 1, null];
  console.log(twice(objs), strangers.map(o => show(() => use(o, 1))).join("|"), twice([...objs, ...strangers.slice(0, 9)]));
  const steps = [() => (Middle.prototype.m = a => a + 10), () => (all[0].prototype.m = a => a + 100), () => (Top.prototype.m = a => a + 1000), () => delete Middle.prototype.m, () => (Middle.prototype.none = 1), () => (Object.prototype.maybe = () => 7), () => delete Object.prototype.maybe,
    () => Object.defineProperty(Top.prototype, "g", { get: () => -1 }), () => Object.defineProperty(Middle.prototype, "s", { value: 1, writable: true }), () => Object.setPrototypeOf(all[2].prototype, Middle.prototype), () => Object.setPrototypeOf(Middle.prototype, { m: () => 5, g: 6 }),
    () => Object.setPrototypeOf(objs[0], all[3].prototype), () => (objs[4].m = () => 9), () => Object.defineProperty(Top.prototype, "m", { get: () => () => 11 }), () => Object.setPrototypeOf(Top.prototype, new Proxy({}, { get: (t, k) => (k === "none" ? 2 : undefined) }))];
  console.log(steps.map(step => (step(), twice(objs))).join("|"));
  let turn = 0;
  const changing = [...objs.slice(1), { k: 0, g: 0, m(a) { if (++turn % 200 === 0) { const t = turn; Object.defineProperty(all[2].prototype, "m", { value: () => t, configurable: true }); } return a; } }];
  console.log(twice(changing));
}
