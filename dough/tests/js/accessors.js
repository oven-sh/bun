// Accessors that objects have as their own, and what becomes of them while they are in use
const make = n => ({ n, get v() { return this.n + n; }, set v(x) { this.n = x & 255; }, get fixed() { return 1; } });
const read = o => o.v, write = (o, x) => { o.v = x; }, strictly = (o, x) => { "use strict"; try { o.fixed = x; return 0; } catch { return 1; } };
class Counter { static n = 0; static get v() { return Counter.n; } static set v(x) { Counter.n = x & 15; } }
const defined = Object.defineProperty({ n: 1 }, "v", { get() { return this.n * 2; }, set(x) { this.n = x & 7; }, configurable: true, enumerable: true });
const changes = [
  o => Object.defineProperty(o, "v", { get: () => 7 }),
  o => Object.defineProperty(o, "v", { set: undefined }),
  o => Object.defineProperty(o, "v", { get: undefined }),
  o => Object.defineProperty(o, "v", { value: 3, writable: true }),
  o => Object.defineProperty(o, "v", { value: 4, writable: false }),
  o => Object.defineProperty(o, "v", { get: Date.prototype.getTime.bind(new Date(5)) }),
  o => Object.defineProperty(o, "v", { get: new Proxy(() => 9, {}) }),
  o => delete o.v,
  o => delete o.n,
  o => (delete o.v, Object.setPrototypeOf(o, { get v() { return 11; } })),
  o => Object.freeze(o),
  o => o.__defineGetter__("v", () => 13),
  o => { for (let i = 0; i < 200; i++) o["k" + i] = i; },
  o => Object.defineProperty(o, "v", { get() { throw new Error("no"); } }),
];
const pool = Array.from({ length: 8 }, (_, i) => make(i));
let sum = 0;
for (let round = 0; round <= changes.length; round++) {
  for (let i = 0; i < 6000; i++) {
    const o = pool[i & 7];
    try { write(o, i); sum += read(o) | 0; } catch { sum++; }
    sum += strictly(o, i) + o.fixed;
    Counter.v = Counter.v + 1;
    defined.v = defined.v + i;
    sum += Counter.v + (defined.v | 0) + read(Object.create(pool[7])) + (read({ v: i & 3 }) | 0);
  }
  console.log(round, sum, pool.map(o => { try { return o.v; } catch (e) { return e.message; } }).join());
  if (round < changes.length) changes[round]((pool[round % 7] = make(round)));
  if (round === 5) Object.defineProperty(Counter, "v", { get: () => 2, set() {} });
  if (round === 8) Object.defineProperty(defined, "v", { value: 1, writable: true });
}
const only = { held: 0, get v() { return this.held; }, set v(x) { this.held = x; } };
for (let i = 0; i < 60000; i++) {
  only.v = (only.v + 1) & 255;
  if (i === 40000) Object.defineProperty(only, "v", { get() { return this.held + 2; } });
  if (i === 50000) Object.defineProperty(only, "v", { value: 0, writable: true });
}
console.log(only.v, only.held, JSON.stringify(pool.slice(7)), JSON.stringify(defined));
