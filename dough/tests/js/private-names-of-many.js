// Private names in objects of many shapes
const show = f => { try { return String(f()); } catch (e) { return e.name + ": " + e.message; } };
const family = () => class B {
  #x; #y = 2; #log = [];
  constructor(x) { this.#x = x; }
  x() { return this.#x; }
  setX(v) { this.#x = v; }
  #twice() { return this.#x * 2; }
  get #both() { this.#log.push("g"); return this.#y; }
  set #both(v) { this.#log.push("s"); this.#y = v; }
  get #reads() { return 7; }
  set #writes(v) { this.#y = -v; }
  static #count = 0;
  static #helper() { return ++B.#count; }
  static get #now() { return B.#count; }
  static next() { return B.#helper() + B.#now; }
  static nextOf(o) { return o.#helper(); }
  static x(o) { return o.#x; }
  static put(o, v) { o.#x = v; }
  static twice(o) { return o.#twice(); }
  static method(o) { return o.#twice; }
  static over(o) { o.#twice = 1; }
  static both(o) { return o.#both; }
  static bump(o) { return o.#both++; }
  static reads(o) { return o.#reads; }
  static readsNot(o) { o.#reads = 1; }
  static writes(o, v) { o.#writes = v; }
  static writesNot(o) { return o.#writes; }
  static is(o) { return #x in o; }
  static hasMethod(o) { return #twice in o; }
  static hasBoth(o) { return #both in o; }
  static log(o) { return o.#log.splice(0).join(""); }
};
function round(B, Other, n) {
  const subs = Array.from({ length: n }, (_, k) => class extends B { ["f" + k] = k; #own = k; own() { return this.#own; } });
  const objs = Array.from({ length: 24 }, (_, i) => new subs[i % n](i));
  let sum = 0;
  for (let i = 0; i < 4000; i++) {
    const o = i % 7 === 0 ? new subs[i % n](i & 15) : objs[i % 24];
    B.put(o, (B.x(o) + 1) & 255), o.setX(o.x() ^ 1), B.writes(o, i & 3);
    sum = (sum + B.twice(o) + B.both(o) + B.bump(o) + B.reads(o) + o.own() + B.log(o).length + B.next()) % 1000003;
    sum += B.is(o) + B.hasMethod(o) + B.hasBoth(o) + B.is(i & 1 ? {} : o) + Other.is(o) + (B.method(o) === B.method(objs[0]));
  }
  const strangers = [{}, new Other(1), [], () => 1, new Proxy(objs[0], {}), Object.create(objs[0]), 1, null, undefined, "s", subs[0], B];
  const all = ["x", "put", "twice", "over", "both", "bump", "reads", "readsNot", "writes", "writesNot", "is", "hasMethod", "hasBoth", "nextOf"];
  console.log(n, sum);
  for (const name of all) console.log(name, [objs[0], ...strangers].map(o => show(() => B[name](o, 1))).join("|"));
}
const [A, C] = [family(), family()];
for (const n of [1, 2, 3, 5, 9]) round(family(), A, n);
round(A, C, 2), round(C, A, 3), round(A, C, 6);

// What a constructor is handed in place of a new object
class Same { constructor(o) { return o; } }
class Stamp extends Same {
  #a = 1; #m() { return this.#a; } get #g() { return this.#a + 1; } set #g(v) { this.#a = v; }
  static all(o) { o.#g = o.#g + o.#m(); return o.#a; }
  static has(o) { return #g in o; }
}
const kinds = [() => ({}), () => ({ a: 1 }), () => [1, 2], () => function () {}, () => () => 1, () => new Map(), () => new Proxy({}, {}), () => Object.create(null), () => new Error("e"), () => /a/, () => new Uint8Array(2), () => class {}, () => { const d = { a: 1, b: 2 }; delete d.a; return d; }, () => { const p = {}; Object.create(p); return p; }];
let stamped = 0;
for (let i = 0; i < 6000; i++) {
  const o = kinds[i < 2000 ? i & 1 : i % kinds.length]();
  stamped += Stamp.has(o) ? 100 : 0;
  new Stamp(o);
  stamped += Stamp.all(o) + Stamp.has(o) + Reflect.ownKeys(o).length;
}
console.log(stamped);
for (const make of kinds) {
  const o = make();
  console.log(show(() => Stamp.all(new Stamp(o))), show(() => new Stamp(o)), ...[Object.freeze, Object.seal, Object.preventExtensions].map(f => show(() => Stamp.all(new Stamp(f(make()))))));
}
for (const f of [Object.freeze, Object.seal, Object.preventExtensions]) {
  let s = 0;
  for (let i = 0; i < 3000; i++) s += Stamp.all(i & 1 ? f(new Stamp({})) : new Stamp({ a: 1 }));
  console.log(s);
}

// Properties come and go around them, and there are many
class Wide { #first = 1; static first(o) { return o.#first; } static set(o, v) { o.#first = v; } }
const far = new Function("W", "return class extends W { " + Array.from({ length: 40 }, (_, i) => "p" + i + " = " + i + ";").join(" ") + " #last = 5; #m() { return 1; } static last(o) { return o.#last++ + o.#m(); } }")(Wide);
const wides = Array.from({ length: 8 }, (_, k) => new (class extends far { ["q" + k] = 1; })());
let wide = 0;
for (let i = 0; i < 6000; i++) {
  const o = wides[i & 7];
  if (i === 3000) delete wides[1].p3, (wides[2].late = 1), Object.setPrototypeOf(wides[3], null), Object.create(wides[4]);
  if (i === 4000) for (let k = 0; k < 200; k++) wides[5]["n" + k] = k, delete wides[1]["p" + k];
  Wide.set(o, Wide.first(o) + 1), (wide += far.last(o) + Wide.first(o));
}
console.log(wide);

// Of a class that gets and loses others
class Static { static #n = 0; static a = 1; static #b = 2; static step() { return Static.#n++ + Static.#b; } static viaThis() { return this.#n; } }
class Below extends Static {}
let steps = 0;
for (let i = 0; i < 5000; i++) {
  if (i === 2000) delete Static.a, delete Static.name;
  if (i === 3000) for (let k = 0; k < 50; k++) Static["s" + k] = k;
  if (i === 4000) for (let k = 0; k < 50; k++) delete Static["s" + k];
  steps += Static.step() + Static.viaThis();
}
console.log(steps, show(() => Below.viaThis()));

// An accessor that throws, and one that changes the object
class Odd { #n = 0; get #bad() { if (++this.#n % 1000 === 0) throw new Error("at " + this.#n); this["k" + (this.#n & 3)] = 1; return this.#n; } read() { return this.#bad; } }
const odds = [new Odd(), new (class extends Odd {})()];
let caught = "";
for (let i = 0; i < 5000; i++) try { odds[i & 1].read(); } catch (e) { caught += e.message + /#bad/.test(e.stack) + ";"; }
console.log(caught);
