// Copies know what a loop has been stepping through, until it is something else.
function* upTo(n) { for (let i = 0; i < n; i++) yield i; }
function* fails(n) { for (let i = 0; i < n; i++) { if (i === n - 2) throw new RangeError("at " + i); yield i; } }
function* cleans(log) { try { yield 1; yield 2; yield 3; } finally { log.push("clean"); } }
function* passes(inner) { yield* inner; return 5; }
function* itself(box) { yield 1; yield box.it.next().value; }
const sums = [0, 1, 2].map(k => [
  it => { let s = 0; for (const v of it) s += v; return s; },
  it => { let s = 1; for (const v of it) s += v * 2; return s; },
  it => { let s = 2; for (const v of it) s += v * 3; return s; },
][k]);
const pairsOfMaps = it => { let s = 0; for (const [k, v] of it) s += k * 3 + v; return s; };
const pairsOfLists = it => { let s = 0; for (const [i, v] of it) s += i * 5 + (v ?? 100); return s; };
const firstFrom = (it, n) => { for (const v of it) if (v >= n) return v; return -1; };
const changing = (c, change) => { let s = ""; for (const v of c.keys()) { s += v; change(c, v); if (s.length > 12) break; } return s; };
const caught = f => { try { return f(); } catch (e) { return e.name; } };
const odd = (all, each) => all.filter(x => (each(all, x), x & 1));
const twice = all => all.flatMap(x => (x & 1 ? [x, x] : x));
class Base { method() {} get size() { throw new Error("read"); } }
class Derived extends Base { own = 1; }
const has = o => ("method" in o) + 2 * ("size" in o) + 4 * ("own" in o) + 8 * ("later" in o);

const list = [1, 2, 3, 4, 5], set = new Set(list), map = new Map(list.map(x => [x, x * x])), derived = new Derived();
function round(i) {
  const log = [];
  return [
    sums[0](upTo(i & 7)), sums[1](i & 1 ? set : map.values()), sums[2](i & 1 ? list.values() : list.keys()), pairsOfMaps(map), pairsOfLists(list.entries()),
    firstFrom(cleans(log), i & 3), log.length, changing(new Set(list), () => {}), caught(() => sums[0](fails(i & 7))), odd(list, () => {}).length, twice(list).length, has(derived),
  ].join();
}
let seen = new Set();
for (let i = 0; i < 30000; i++) seen.add(round(i));
console.log([...seen].sort().join("\n"));

function surprises() {
  const box = {}, others = () => [upTo(4), passes(upTo(3)), passes(list), set, map.keys(), list.values(), "123", new Uint8Array(list).values(), upTo(9).take(3), "a1b2".matchAll(/\d/g), list];
  for (const sum of sums) console.log(others().map(it => String(sum(it))).join());
  const pairs = () => [map, set.entries(), list.entries(), [1, , 3].entries(), new Float64Array([1.5, 2.5]).entries(), [[1, 2], [3, 4]], passes(map), Object.entries({ 7: 8 })];
  for (const sum of [pairsOfMaps, pairsOfLists]) console.log(pairs().map(sum).join());
  console.log(caught(() => sums[0]((box.it = itself(box)))), box.it.next().done);
  console.log(changing(new Set(list), (c, v) => c.delete(v + 1)), changing(new Set(list), (c, v) => c.add(v + 4)), changing(new Set(list), c => c.clear()));
  console.log(changing(new Map(map), (c, v) => (c.delete(v), c.set(v, 0))), changing(list.slice(), (c, v) => v < 3 && c.push(0)), changing(list.slice(), c => c.pop()));
  console.log(odd(list.slice(), all => all.pop()).join(), odd([1, , 3], () => {}).join(), twice([1, , [2, , 3]]).join());
  class Fixed extends Array { static get [Symbol.species]() { return function () { return Object.freeze([]); }; } }
  class Longer extends Array { static get [Symbol.species]() { return function () { return [7, 7, 7, 7, 7, 7]; }; } }
  console.log(caught(() => odd(Fixed.from(list), () => {})), odd(Longer.from(list), () => {}).join());
  console.log(has(derived), has(new Base()), has({}), has(new Proxy(derived, { has: (t, k) => k === "later" })), has(Object.create(new Proxy({}, { has: () => true }))));
}
surprises();
Base.prototype.later = 1;
console.log(has(derived), delete Base.prototype.method, has(derived), round(3));
Object.setPrototypeOf(Derived.prototype, null);
console.log(has(derived));
for (const it of [upTo(0), set.values(), map.entries(), list.values()]) {
  let proto = Object.getPrototypeOf(it);
  while (!Object.hasOwn(proto, "next")) proto = Object.getPrototypeOf(proto);
  const next = proto.next;
  let calls = 0;
  proto.next = function (v) { calls++; return next.call(this, v); };
  console.log(round(5), round(6), calls);
}
surprises();
