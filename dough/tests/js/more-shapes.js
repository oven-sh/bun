// A place in the code that meets several shapes, of all kinds, while what they inherit changes.
let sum = 0;
const mix = v => (sum = (Math.imul(sum, 31) + (typeof v === "number" ? v : String(v).length * 7 + String(v).charCodeAt(0))) | 0);
const show = what => (console.log(what, sum), (sum = 0));
const padded = (n, o = {}) => { for (let i = 0; i < n; i++) o["p" + i] = i; return o; };
const makers = {
  own: n => Object.assign(padded(n), { x: n }),
  method: n => padded(n, Object.create({ x() { return n; } })),
  absent: n => padded(n, Object.create({ other: n })),
  inherited: n => padded(n, Object.create(Object.assign(padded(n), { x: 100 + n }))),
  far: n => padded(n, Object.create(Object.create({ x: 200 + n }))),
  getter: n => padded(n, Object.create({ get x() { return this.p0 + 300 + n; }, set x(v) { this.set = v + n; } })),
  farGetter: n => padded(n, Object.create(Object.create({ get x() { return 400 + n; }, set x(v) { this.set = v - n; } }))),
  ownGetter: n => Object.defineProperty(padded(n), "x", { get() { return 500 + n; }, set(v) { this.set = v * 2; }, configurable: true }),
  readOnly: n => Object.defineProperty(padded(n), "x", { value: 600 + n }),
};
const kinds = Object.keys(makers), many = (n, text) => new Function("return [" + Array(n).fill(text) + "]")();
const places = many(63, "[function (o) { return o.x; }, function (o, v) { o.x = v; }]");
for (let from = 0; from < kinds.length; from++) for (const [count, step] of [[2, 1], [3, 2], [4, 0], [5, 2], [6, 1], [6, 0], [12, 1]]) {
  const [read, write] = places.pop();
  const make = i => makers[kinds[(from + step * i) % kinds.length]](i + 1);
  const all = Array.from({ length: count }, (_, i) => make(i));
  for (let i = 0; i < 400; i++) {
    const k = i % 7 === 0 ? i % count : (i >> 5) % count, o = all[k], proto = Object.getPrototypeOf(o);
    if (i === 100 && proto !== Object.prototype) Object.defineProperty(proto, "x", { value: -1, configurable: true, writable: true });
    if (i === 160 && proto !== Object.prototype) delete proto.x;
    if (i === 220 && proto !== Object.prototype) Object.defineProperty(proto, "x", { get: () => -2, set(v) { this.late = v; }, configurable: true });
    if (i === 280 && count === 5 && typeof Bun === "object") Bun.gc(true);
    if (i === 320) Object.prototype.x = -3;
    if (i === 350) delete Object.prototype.x;
    const v = read(o);
    mix(typeof v === "function" ? v() : v);
    const fresh = i & 3 ? Object.create(proto, Object.getOwnPropertyDescriptors(o)) : make(k);
    write(fresh, i);
    mix(Object.keys(fresh).join() + fresh.set + fresh.late + typeof fresh.x);
  }
  show(kinds[from] + " " + count);
}

const primitives = ["s", 1, true, Symbol.iterator, 2n, String.prototype, Number.prototype, Boolean.prototype];
for (const [i, c] of [String, Number, Boolean, Symbol, BigInt].entries())
  Object.defineProperty(c.prototype, "y", i % 3 === 0 ? { value: i, configurable: true } : i % 3 === 1 ? { get() { "use strict"; return typeof this; }, configurable: true } : { value: () => i, configurable: true });
const ofPrimitives = many(14, "o => o.y");
for (let count = 2; count <= primitives.length; count++) for (const turn of [0, 5]) {
  const read = ofPrimitives.pop();
  for (let i = 0; i < 1500; i++) { const v = read(primitives[(i + turn) % count + (turn && count < 4 ? 4 : 0)]); mix(typeof v === "function" ? v() : v); }
}
show("primitives");

const wide = [70000, 9000, 66000, 8191, 8192, 65534, 65535].map(n => Object.assign(padded(n), { z: n })), heirs = wide.map(o => Object.create(o));
const readZ = o => o.z, writeZ = (o, v) => { o.z = v; };
for (let i = 0; i < 6000; i++) { const k = (i >> 4) % wide.length; writeZ(wide[k], i); mix(readZ(wide[k])); mix(readZ(heirs[k])); }
for (const [k, one] of many(wide.length, "o => ++o.z").entries()) for (let i = 0; i < 3000; i++) mix(one(wide[k]));
show("far slots");

const names = Array.from({ length: 66000 }, (_, i) => "g" + i);
for (const n of names) globalThis[n] = 1;
const far = (0, eval)("(function (v) { g65999 = v; g10 = v + 1; return g65999 + g65600 + g10; })");
for (let i = 0; i < 5000; i++) mix(far(i));
show("far globals");

class A { #p = 1; static has(o) { return #p in o; } get() { return this.#p; } put(v) { this.#p = v; } }
const family = Array.from({ length: 6 }, (_, n) => class extends A { constructor() { super(); padded(n, this); } });
const again = () => class { #p = 2; get() { return this.#p; } put(v) { this.#p = v; } };
for (let i = 0; i < 6000; i++) { const o = new family[i % 6](), other = new (again())(); o.put(i); other.put(-i); mix(o.get() + other.get() + A.has(o) + A.has(other)); }
show("private names");

const symbols = [Symbol("a"), Symbol("b"), Symbol("c")], byKey = (o, k) => o[k], toKey = (o, k, v) => { o[k] = v; };
const keyed = Array.from({ length: 7 }, (_, n) => padded(n, Object.create({ [symbols[0]]: () => n, [symbols[1]]: n })));
for (let i = 0; i < 9000; i++) { const k = symbols[(i / 1500 | 0) % 3], o = keyed[i % (1 + (i >> 9) % 7)], v = byKey(o, k); mix(typeof v === "function" ? v() : v); if (i % 5 === 0) toKey(o, symbols[2], i); }
show("symbols");

const word = s => { switch (s) { case "one": return 1; case "two": return 2; case "three": return 3; case "four": return 4; case "five": return 5; case "six": return 6; default: return 0; } };
for (let i = 0; i < 9000; i++) mix(word(["one", "six", "no", "three", 5][i % 5]));
show("cases");
