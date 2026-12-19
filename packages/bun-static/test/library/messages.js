// The text of errors. This stays closed.
import { one, show } from "./common.js";

class Point {
  #x = one;
  static x(o) {
    return o.#x;
  }
}
const pick = (wanted, other) => (one ? wanted : other);
const [nothing, absent] = [pick(null, { a: { b: 1 } }), pick(undefined, [1])];
for (const value of [5, -0.5, "text", true, null, undefined, new Point(), [one], { one }]) {
  const holder = { run: pick(value, () => 1) };
  show("call", () => [holder.run(one, "é字")]);
  show("new", () => [new holder.run(one)]);
}
const frozen = pick({ x: one }, null);
show("value", () => [frozen()]);
show("read", () => nothing.a.b);
show("method", () => [nothing.a.toString()]);
show("store", () => (nothing.a = 2));
show("update", () => nothing.a++);
show("update by key", () => absent[one]++);
show("callee of new", () => new nothing.a.b());
show("object pattern", ({ a } = nothing) => a);
show("empty pattern", ({} = nothing) => 1);
show("array pattern", ([first] = absent) => first);
show("loop", () => {
  for (const item of absent) return item;
});
show("spread of nothing", () => [...absent]);
show("spread of a number", () => [...pick(one, [])]);
show("map of a number", () => new Map(pick(one, [])));
show("in", () => "a" in one);
show("instanceof", () => one instanceof frozen);
show("private", () => [Point.x(pick({}, new Point()))]);
show("class", () => [Point()]);
show("keys", () => [Object.keys(nothing)]);
show("tail call", () => Object.keys(nothing));
show("entries", () => Object.entries(nothing));
show("receiver", () => "".trim.call(pick(null, "")));
show("brand", () => Map.prototype.has.call(pick(new Set(), new Map()), 1));
show("no slots", () => Object.create(Map.prototype).has(one));
show("callback", () => new Set([one]).forEach(pick(one, () => {})));
show("apply", () => [pick.apply(null, one)]);
show("bound", () => [pick.bind().length, pick.bind(null, one).length]);
show("number", () => (1).toFixed.call(pick("1", 1)));
show("parseInt", () =>
  [2, 8, 16, 32].map(radix => parseInt("1011".repeat(20) + one, radix)).concat(parseInt("9876543210123456e" + one, 16)),
);
for (const source of ["(", "[b-a]", "a**", "(?<a>.)(?<a>.)", "\\", "a/b\n[/]\\/"])
  show("pattern", () => new RegExp(pick(source, "")).source);
show("flags", () => new RegExp("a", pick("gg", "")));

for (const d of [{ value: 2 }, { enumerable: true }, { configurable: true }, { writable: true }, { get: one }])
  show("define", () => Object.defineProperty(Object.defineProperty({ other: 1 }, "fixed", { value: one }), "fixed", d));
show("closed", () => (Object.seal({ sealed: one }).added = 1));

// What programs tell values apart by.
show("kinds", () =>
  [
    async () => one,
    function* () {
      yield one;
    },
  ].map(f => [f.constructor.name, Object.prototype.toString.call(f)]),
);
class Late extends Error {
  constructor(message) {
    super();
    this.message = message;
  }
}
for (const error of [new Late("a"), new Error(), new Error("a"), new Error("a", { cause: one })])
  show("listed", () => ((error.message = "b"), (error.cause = 2), error));
const order = [];
let ticks = Promise.resolve();
for (let n = 0; n < 6; n++) ticks = ticks.then(() => order.push(n));
for (const result of [one, { one }, Promise.resolve(), { then: done => done() }])
  Promise.resolve()
    .finally(() => result)
    .then(() => order.push("finally"));
ticks.then(() => console.log(order.join()));

const PIECES = [..."{}[],:\"\\u1-0.eE+ x'#\n=", "true", "null", '"a"', '"a":', "12", "\\u00"];
for (let n = 0, seed = one; n < 4000; n++) {
  let text = ["", "[", '{"k":', '{"k":1,', '"'][n % 5];
  for (let count = n % 7; count--;) text += PIECES[(seed = (seed * 48271) % 2147483647) % PIECES.length];
  show(JSON.stringify(text), () => JSON.parse(text));
}

show("without new", () => [Promise(() => one)]);
show("without new", () => [WeakMap()]);
show("no entries", () => [Object.fromEntries(pick(null, []))]);
const weak = new WeakMap();
show("inserted", () => [weak.getOrInsert(weak, one), weak.getOrInsertComputed(weak, () => 2)]);
show("weak key", () => [weak.getOrInsertComputed(one, () => console.log("called"))]);
show("no callback", () => [weak.getOrInsertComputed({}, one)]);
show("kinds of iterators", () => [[one].values().constructor.name, (function* () {})().constructor.name]);
show("a BigInt and an object", () => [BigInt(one) == { valueOf: () => 1n }, { valueOf: () => 2 } != BigInt(one)]);
show("symbols of nothing", () => [Object.getOwnPropertySymbols(nothing)]);
