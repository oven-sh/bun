// Calls of bound functions and instanceof, often enough to be compiled, while what they rest on changes.
const out = [];
const often = (f, n = 3000) => {
  let last;
  for (let i = 0; i < n; i++) last = f(i);
  return last;
};
function add(a, b, c) {
  "use strict";
  return (this === undefined ? "u" : this.k) + ":" + a + b + c + arguments.length;
}
function sloppy(a) {
  return (this === globalThis) + typeof this + a;
}
const fixed = add.bind({ k: 1 }, "x");
out.push(often(i => fixed(i)), often(i => fixed(i, 2, 3)), often(i => fixed.call({ k: 9 }, i)), often(i => fixed.apply(null, [i, 1])));
const through = (f, i) => f(i);
for (const f of [add.bind({ k: 1 }, 1), add.bind({ k: 2 }, 2), add.bind(undefined, 3), add.bind({ k: 4 }), add.bind({ k: 5 }, 1, 2, 3, 4), sloppy.bind(null), sloppy.bind(5), fixed.bind(null, 7), add, Math.abs.bind(null)])
  out.push(often(i => through(f, i)));
const holders = [1, 2, 3].map(k => ({ done: add.bind({ k }, k) }));
out.push(often(i => holders[i % 3].done(i)));
const slice = Function.prototype.call.bind(String.prototype.slice), has = Function.prototype.call.bind(Object.prototype.hasOwnProperty), apply = Function.prototype.apply.bind(Math.max);
out.push(often(i => slice("abcdef", i % 4)), often(i => has({ a: 1 }, i & 1 ? "a" : "b")), often(i => apply(null, [i, 5])));
const thrower = (i => { if (i === 2500) throw new RangeError("at " + i); return i; }).bind(null), Klass = class {}.bind(null);
for (const f of [thrower, Klass]) try { often(i => f(i)); } catch (e) { out.push(e.name); }
const deep = function (n) { return n === 0 ? 0 : 1 + again(n - 1); }, again = deep.bind(null), endless = function () { return forever() + 1; }, forever = endless.bind(null);
out.push(often(i => again(i % 20)));
try { forever(); } catch (e) { out.push(e.name); }

class Mine extends Error {}
const moving = {}, values = [[], new TypeError("x"), new Mine(), new Map(), new Uint8Array(1), Promise.resolve(), new Date(0), /x/, () => {}, {}, Object.create(null), 5, "s", null, undefined, Symbol.iterator,
  new Proxy([], {}), new Proxy({}, { getPrototypeOf: () => Map.prototype }), Object.create(new Proxy({}, { getPrototypeOf: () => Error.prototype })), moving, Object(1n), (function* () {})(), Error.prototype, Mine];
const asks = [v => v instanceof Array, v => v instanceof Error, v => v instanceof TypeError, v => v instanceof Map, v => v instanceof Uint8Array, v => v instanceof Promise, v => v instanceof Date,
  v => v instanceof RegExp, v => v instanceof Function, v => v instanceof Object, v => v instanceof BigInt, v => v instanceof Mine, v => v instanceof Symbol];
const all = () => asks.map(ask => values.map(v => +often(() => ask(v), 120)).join("")).join();
const steps = [
  () => {},
  () => Object.setPrototypeOf(moving, Map.prototype),
  () => Object.setPrototypeOf(Map.prototype, Date.prototype),
  () => Object.defineProperty(RegExp, Symbol.hasInstance, { value: v => v === 5, configurable: true }),
  () => Object.defineProperty(Error, Symbol.hasInstance, { value: v => v === "s", configurable: true }),
  () => delete Error[Symbol.hasInstance],
  () => Object.defineProperty(Object.getPrototypeOf(Uint8Array), Symbol.hasInstance, { get: () => v => v === null, configurable: true }),
  () => Object.setPrototypeOf(Date, { [Symbol.hasInstance]: v => v === undefined }),
  () => Object.setPrototypeOf(Promise, null),
  () => Object.setPrototypeOf(Mine.prototype, Array.prototype),
];
for (const step of steps) step(), out.push(all());
for (const right of [Math.abs, Proxy, parseInt]) try { out.push(often(() => moving instanceof right)); } catch (e) { out.push(e.name); }
console.log(out.join("\n"));
