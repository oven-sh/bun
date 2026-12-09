// Copies open what a script has written for iteration, and ask for each part once.
const log = [];
class List { constructor(...all) { this.all = all; } *[Symbol.iterator]() { for (const v of this.all) yield v; } }
class Other { constructor(n) { this.n = n; } [Symbol.iterator]() { return [this.n, this.n].values(); } }
class Steps { constructor(n) { this.n = n; this.i = 0; } [Symbol.iterator]() { return this; } next() { return this.i < this.n ? { value: this.i++, done: false } : { value: undefined, done: true }; } return() { log.push("return"); return {}; } }
const range = n => ({ [Symbol.iterator]() { let i = 0; return { next: () => (i < n ? { value: i++, done: false } : { value: undefined, done: true }) }; } });
const loops = [
  it => { let s = 0; for (const v of it) s += v; return s; },
  it => { let s = 1; for (const v of it) s += v * 2; return s; },
  it => { let s = 2; for (const v of it) { if (v > 2) break; s += v; } return s; },
  it => { let s = 3; for (const v of it) s -= v; return s; },
];
const named = (k, v) => ({ first: 1, [k]() { return v; }, get [k + "!"]() { return v; }, last: 2 });
const show = o => Reflect.ownKeys(o).map(k => { const d = Object.getOwnPropertyDescriptor(o, k); return [String(k), d.enumerable, d.writable, d.configurable, (d.value ?? d.get).name].join(":"); }).join();
const cut = (all, ...how) => [all.splice(...how).join(""), all.join(""), all.length].join("|");
const seen = new Set();
for (let i = 0; i < 20000; i++) {
  seen.add([loops[0](new List(1, 2, i & 3)), loops[1](range(i & 7)), loops[2](new Steps(i & 7)), loops[3](i & 1 ? new Other(2) : new List(4)), log.length].join());
  seen.add(show(named(i & 1 ? "a" : "b", 1)) + cut([1, 2, 3, 4], i & 3, 0, 9) + cut([1, 2, 3, 4], 1, 2, 7, 8, 9) + cut([1, 2, 3, 4], 0, 3, 5));
  log.length = 0;
}
console.log([...seen].sort().join("\n"));

const told = (what, v) => (log.push(what), v);
const others = () => [
  [1, 2], new Set([3]), "45", range(2), new List(), new Steps(1), new Other(1), {}, null, 5, { [Symbol.iterator]: 1 }, { [Symbol.iterator]: Array.prototype.values, length: 1, 0: 6 },
  { get [Symbol.iterator]() { return told("method", () => ({ get next() { return told("next", () => ({ done: true })); } })); } },
  { [Symbol.iterator]() { return 1; } }, { [Symbol.iterator]() { return {}; } }, { [Symbol.iterator]() { return { next: 1 }; } }, { [Symbol.iterator]() { throw new RangeError("no"); } },
  { [Symbol.iterator]() { return { next: (() => ({ done: true })).bind(null) }; } }, { [Symbol.iterator]() { return new Proxy({ next: () => ({ done: true }) }, { get: (t, k) => told(String(k), t[k]) }); } },
  { [Symbol.iterator]() { const g = new List(7)[Symbol.iterator](); g.next = () => told("own", { done: true }); return g; } }, new Proxy(new List(8), {}), (function () { return arguments; })(9),
];
function surprises() {
  for (const loop of loops) console.log(others().map(it => { try { return loop(it); } catch (e) { return e.name + ":" + e.message; } }).join(), log.splice(0).join());
}
surprises();
List.prototype[Symbol.iterator] = function* () { yield 100; };
delete Steps.prototype.return;
surprises();
for (const k of ["first", "last", "__proto__", "1", 2, "a"]) console.log(show(named(k, 1)));
console.log(show({ [Symbol.iterator]() {}, [Symbol()]() {}, [Symbol("")]() {}, get [Symbol.species]() { return 1; }, async *[Symbol.for("x")]() {} }));
for (const how of [[9, 0, 1], [4, 5, 1, 2], [-1, 0, 1], [1, -1, 1], [0, 9, 1], [1.5, 1, 1, 2], [1]]) console.log(cut([1, , 3, 4], ...how));
console.log(cut(Array.from({ length: 5000 }, (_, i) => i & 7), 2, 1, 8, 8, 8).length, cut([1.5, 2.5, 3.5], 1, 0, "x"));
try { cut(Object.freeze([1, 2]), 1, 0, 1); } catch (e) { console.log(e.name); }
