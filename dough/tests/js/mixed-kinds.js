// The same place, values of several kinds
const show = f => { try { return JSON.stringify(f()) ?? "undefined"; } catch (e) { return e.name + ": " + e.message; } };
const many = (n, f) => { let last; for (let i = 0; i < n; i++) last = f(i); return last; };
let made = 0;
const fresh = (args, body) => new Function(args, body + " // " + made++);

// Keys that are a text at times and an integer at others
const log = [];
const odd = [-1, -0, 1.5, 2 ** 31, 2 ** 32 - 1, 2 ** 32, NaN, "0", "01", "-0", "1.5", "", "length", "__proto__", "toString", null, undefined, true, 7n, Symbol.iterator,
  { toString: () => (log.push("t"), "a") }, { [Symbol.toPrimitive]: () => 1 }, [2], { toString() { throw new RangeError("key"); } }];
const holders = [() => ({ a: 1, b: 2, 0: 3, 1: 4 }), () => ({ a: 1 }), () => Object.create({ a: 5, 1: 6 }), () => Object.create(null, { a: { value: 7 }, 1: { value: 8 } }), () => [9, 10], () => "xy",
  () => new Uint8Array(2), () => Object.freeze({ a: 1, 1: 2 }), () => ({ get a() { return 11; }, set a(v) { log.push("a" + v); }, get 1() { return 12; }, set 1(v) { log.push("1" + v); } }),
  () => new Proxy({}, { get: (t, k) => "p" + String(k), has: (t, k) => k === "1", set: (t, k) => (log.push("s" + String(k)), true) }), () => null, () => undefined, () => 5, () => function () {},
  () => Object.preventExtensions({ b: 1 }), () => (function () { return arguments; })(13, 14), () => new (class { static x = 1; a = 15; })(), () => Object.create([16, 17]), () => Object.create(new Proxy({}, { has: () => true, get: () => 18 }))];
for (const keys of [["a", 1], ["a", 0, "b", 1], ["a", 1, "zz", 9], ["a", "b", "c", "d", "e", "f", 0, 1, 2, 70000], [1, 1, 1, 1, 1, 1, 1, "a"]]) {
  for (const strict of ["", '"use strict"; ']) {
    const get = fresh("o, k", "return o[k]"), set = fresh("o, k, v", strict + "o[k] = v; return o"), has = fresh("o, k", "return k in o"), up = fresh("o, k", strict + "return o[k] = (o[k] | 0) + 1");
    const one = holders[0](), other = holders[0](), all = [get, (o, k) => set(o, k, 1), has, up];
    console.log(show(() => many(6000, i => [get(one, keys[i % keys.length]), set(other, keys[i % keys.length], i), has(one, keys[i % keys.length]), up(one, keys[i % keys.length])])));
    console.log(show(() => many(3000, i => set(set({}, keys[i % keys.length], i), keys[(i + 1) % keys.length], "v"))));
    for (let round = 0; round < 2; round++) {
      console.log(holders.map(make => keys.slice(0, 4).map(k => all.map(f => show(() => f(make(), k)).slice(0, 40)).join()).join(";")).join("|"));
      console.log(odd.map(k => all.map(f => show(() => f(holders[0](), k)).slice(0, 60)).join()).join("|"), log.splice(0).join(""));
      many(3000, i => show(() => [get(holders[i % 4](), keys[i % keys.length]), set(holders[i % 3](), keys[i % keys.length], 1), has(holders[i % 4](), keys[i % keys.length])]));
    }
    Object.defineProperty(Object.prototype, 9, { get: () => "above", set(v) { log.push("9" + v); }, configurable: true });
    Object.defineProperty(Object.prototype, "zz", { value: "fixed", configurable: true });
    console.log([9, "zz"].map(k => all.map(f => show(() => f(holders[0](), k))).join()).join("|"), log.splice(0).join(""));
    delete Object.prototype[9], delete Object.prototype.zz;
  }
}

// Length
const long = [() => [1, 2, 3], () => "four", () => new Uint8Array(5), () => ({ length: 6 }), () => { const a = []; a[99999999] = 1; return a; }, () => new String("seven!!"), () => (a, b) => 0, () => null,
  () => ({ get length() { return 9; } }), () => 5, () => (function () { return arguments; })(1), () => new (class extends Array {})(11), () => new Proxy([1], {}), () => "a".repeat(40) + made, () => Symbol.prototype];
for (const n of [2, 3, 4, 6]) {
  const len = fresh("v", "return v.length"), some = long.slice(0, n).map(make => make());
  console.log(many(6000, i => len(some[i % n])), long.map(make => show(() => len(make()))).join());
  many(4000, i => show(() => len(long[i % long.length]())));
  console.log(long.map(make => show(() => len(make()))).join());
}

// Going over lists and others
function* three() { yield 1; yield 2; yield 3; }
const lists = [() => [1, 2, 3], () => new Set([4, 5]), () => "ab", () => three(), () => [1, , 3], () => new Map([[1, 2]]), () => [7].entries(), () => [8, 9].keys(), () => new Uint8Array(2), () => [1.5, 2.5],
  () => (function () { return arguments; })(1, 2), () => ({ [Symbol.iterator]: () => [6].values() }), () => 5, () => Object.assign([1, 2], { [Symbol.iterator]: three }), () => []];
for (const n of [2, 3, 5]) {
  const over = fresh("c, f", "const r = []; for (const x of c) { r.push(x); f(c, r); } return r"), none = () => {}, first = fresh("c", "const [a, b] = c; return [b, a]");
  console.log(show(() => many(5000, i => [over(lists[i % n](), none), first(lists[i % n]())])));
  for (let round = 0; round < 2; round++) {
    console.log(lists.map(make => show(() => [over(make(), none), first(make())])).join("|"));
    console.log([(c, r) => r.length < 5 && c.push(r.length), c => c.pop(), c => (c.length = 0), c => delete c[1], c => (c[1] = "x"), c => (c[99999999] = 0, (c.length = 3)), c => c.unshift(0) && c.splice(2)]
      .map(f => show(() => over([1, 2, 3], f))).join("|"));
    Array.prototype[1] = "proto";
    console.log(show(() => over([1, , 3], none)));
    delete Array.prototype[1];
    many(4000, i => show(() => over(lists[i % lists.length](), none)));
  }
  const spent = [1].values();
  console.log(show(() => [over(spent, none), over(spent, none)]));
  const next = Object.getPrototypeOf(spent).next;
  Object.getPrototypeOf(spent).next = function () { const r = next.call(this); return r.done ? r : { done: false, value: -r.value }; };
  console.log(show(() => many(500, i => over(lists[i % 2](), none))), show(() => over([1, 2], none)));
  Object.getPrototypeOf(spent).next = next;
}

// apply with a list that is written out, to a function that is not known
const callees = [function (a, b) { return [this === undefined, a, b, arguments.length]; }, function (a) { "use strict"; return [this, a]; }, (...r) => r, Math.max, function (a, b, c = 3) { return [a, b, c]; },
  function () {}.bind(1), new Proxy(function () {}, { apply: (t, self, list) => [self, list] }), class A {}, { apply: (self, list) => ["own", self, list] }, Object.assign(function () { return 1; }, { apply: () => "shadow" }),
  null, 5, Object.create(Function.prototype), async function (a) {}, function* (a) { yield a; }, String, Array.of, { apply: Function.prototype.apply }, { apply: Function.prototype.call }];
for (const n of [1, 2, 3, 5]) {
  const bodies = ["return f.apply(t, [x, 2])", "return f.apply(t, [])", "return f.apply(t, [x, , 3])", "const l = [x, 2]; const r = f.apply(t, l); return [r, l]", "return f.apply(t, [log.push('e'), x])",
    "return f.apply(undefined, [x, x, x, x, x, x, x, x, x])", "return f.apply(t, [...[x], 2])", "return f.apply(t, arguments).length", "return f.apply(t, [x], 3)"];
  for (const body of bodies) {
    const by = fresh("f, t, x, log", body);
    console.log(show(() => many(4000, i => by(callees[i % n], 1, i, []))), callees.map(f => show(() => by(f, "t", 4, log)).slice(0, 70)).join("|"), log.splice(0).length);
    many(2500, i => show(() => by(callees[i % callees.length], 1, i, [])));
    console.log(callees.map(f => show(() => by(f, "t", 4, log)).slice(0, 70)).join("|"), log.splice(0).length);
  }
  const by = fresh("f, x", "return f.apply(0, [x])"), apply = Function.prototype.apply;
  many(4000, i => by(callees[i % n], i));
  Function.prototype.apply = function (t, l) { return ["mine", t, l]; };
  console.log(show(() => by(callees[0], 1)));
  Function.prototype.apply = apply;
}

// What comes out of a test of its kind
const values = [{ a: 1, m() { return 2; } }, null, undefined, 0, "", false, { a: 3, m() { return 4; } }, "text", 7, [1], () => 8, NaN, 0n, Symbol.prototype, { b: 1 }];
for (const n of [2, 3, 6, 7]) {
  for (const body of ["const o = v && v.a; return o", "return (v && v.m) ? v.m() : -1", "const f = v && v.m; return f && f()", "const o = v || d; return o.a", "const o = v ?? d; return o.a", "let o = c ? v : d; return o?.a",
    "return typeof v === 'function' ? v() : v", "const o = typeof v === 'object' && v; return o ? o.a : 0", "return Array.isArray(v) ? v.length : ArrayBuffer.isView(v) ? -2 : Number.isInteger(v)"]) {
    const by = fresh("v, d, c", body), d = { a: 9 };
    console.log(show(() => many(5000, i => by(values[i % n], d, i & 1))), values.map(v => show(() => [by(v, d, 0), by(v, d, 1)]).slice(0, 50)).join("|"));
    many(3000, i => show(() => by(values[i % values.length], d, i & 1)));
    console.log(values.map(v => show(() => [by(v, d, 0), by(v, d, 1)]).slice(0, 50)).join("|"));
  }
}

// Tests of what is read past the end
for (const body of ["return Array.isArray(l[i])", "return Number.isInteger(l[i])", "return Object.is(l[i], undefined)", "return Number.isNaN(l[i])", "return ArrayBuffer.isView(l[i])"]) {
  const by = fresh("l, i", body), l = [[1], 2, NaN, new Uint8Array(1), , "x"];
  console.log(many(6000, i => by(l, i % 9)), [-1, 0, 1, 2, 3, 4, 5, 6, 1.5].map(i => by(l, i)).join());
}

// Methods that texts have as well
const either = [() => "abcb", () => ["a", "b", "c"], () => new Uint8Array([1, 2, 3]), () => ({ slice: () => "own", indexOf: () => -7, includes: () => 0, concat: () => "c", at: () => "t", toString: () => "s", lastIndexOf: () => 9 }), () => new String("xby"),
  () => 5, () => null, () => undefined, () => new (class extends Array { at() { return "sub"; } })(2), () => Object.assign(["b"], { slice: () => "shadow" }), () => "世b界", () => "", () => [], () => String.prototype, () => true, () => new Proxy(["b"], {})];
for (const n of [2, 3, 4, 5]) {
  for (const call of ["slice(1)", "slice(k, -1)", 'indexOf("b")', 'includes("b")', 'concat("b")', "at(-1)", "at(k)", "toString()", 'lastIndexOf("b")', "slice(log.push(1))", "valueOf()", 'hasOwnProperty("length")']) {
    const by = fresh("v, k, log", "const r = v." + call + "; return [r, typeof v]"), some = either.slice(0, n).map(make => make()), name = call.slice(0, call.indexOf("("));
    console.log(show(() => many(5000, i => by(some[i % n], i & 1, []))), either.map(make => show(() => by(make(), 1, log))).join("|"), log.splice(0).length);
    for (const proto of [String.prototype, Array.prototype]) {
      const was = Object.getOwnPropertyDescriptor(proto, name);
      Object.defineProperty(proto, name, { value() { return "patched"; }, configurable: true, writable: true });
      const got = [show(() => by(some[0], 0, [])), show(() => by(some[1], 0, []))];
      if (was) Object.defineProperty(proto, name, was);
      else delete proto[name];
      console.log(got[0] + got[1]);
    }
  }
}
for (const body of ["return `${v}`", "return String(v)", "return `<${v}>`.length", "return '' + v", "return ArrayBuffer.isView(v)"]) {
  const by = fresh("v", body), all = [1, "a", 1023, 1024, -1, -0, 1.5, null, undefined, true, 7n, Symbol.iterator, [1, 2], { toString: () => "o" }, new Uint8Array(1), new DataView(new ArrayBuffer(1)), new ArrayBuffer(1), 2 ** 31];
  for (const n of [1, 2, 5, 10]) console.log(many(4000, i => by(all[i % n])), all.map(v => show(() => by(v))).join("|"));
}

// Short lists that are copied, and tags
const short = [() => [], () => [1], () => [1, "b"], () => [1, 2, 3], () => [1, 2, 3, 4], () => [1, 2, 3, 4, 5], () => [, 1], () => [1, , 3], () => [1, 2, , 4], () => [1, 2, 3, ,], () => [undefined, null], () => [1.5, 2.5]];
for (const body of ["return [...l]", "return l.slice()", "return l.slice(k)", "return l.slice(k, 3)", "return l.slice(-k)", "return l.slice(0, -k)", "return l.slice(k, k)", "return l.slice(3, k)", "return l.slice(k, 2 ** 31 - 1)", "const c = l.slice(k); c.push(7, 8, 9); c[0] = 0; return [c, l]",
  "return Object.keys(Object.fromEntries(l.map((v, i) => ['k' + i, v]).filter(Boolean)))", "const o = Object.fromEntries(l.map((v, i) => ['q' + i, v]).filter(Boolean)), a = Object.keys(o); a.push('z'); a[0] = 1; return [a, Object.keys(o)]",
  "const o = Object.fromEntries(l.map((v, i) => ['s' + i, v]).filter(Boolean)); for (const n in o) o[n] = k; return o", "'use strict'; const o = Object.freeze({ a: 1, ['t' + l.length]: 2 }); for (const n in o) o[n] = k; return o",
  "const o = { a: 1, b: 2, c: 3 }; for (const n in o) { delete o.b; o[n] = k; } return o", "const o = Object.create({ up: 1, set s(v) { this.got = v; } }); o.a = 1; for (const n in o) o[n] = k; return o"]) {
  const by = fresh("l, k", body), some = short.map(make => make()), has = r => (Array.isArray(r) ? r.length + Object.keys(r).join("") : "");
  many(5000, i => show(() => by(some[i % (i < 2500 ? 6 : some.length)], i & 1)));
  console.log(short.map(make => [0, 1, 2, 5].map(k => show(() => { const r = by(make(), k); return [r, has(r)]; })).join()).join("|"));
}
const tagOf = fresh("v", "return Object.prototype.toString.call(v)"), tagged = [[], {}, "s", 1, null, undefined, true, () => {}, new Date(0), /a/, new Map(), Symbol(), 1n, new Error(), (function () { return arguments; })(), new (class extends Array {})(), /a/.exec("a"),
  Object.create(null), { [Symbol.toStringTag]: "Own" }, Object.assign([], { [Symbol.toStringTag]: "List" }), new Proxy([], {}), new Uint8Array(1), Math, new String(""), new Number(1), Array.prototype, String.prototype, Number.prototype, 1.5, Object.freeze([1])];
for (const n of [1, 4, tagged.length]) {
  console.log(many(5000, i => tagOf(tagged[i % n])), tagged.map(tagOf).join());
  for (const proto of [Array.prototype, String.prototype, Number.prototype, Object.prototype]) {
    Object.defineProperty(proto, Symbol.toStringTag, { value: "Late", configurable: true });
    console.log(tagged.slice(0, 8).map(tagOf).join());
    delete proto[Symbol.toStringTag];
  }
}
