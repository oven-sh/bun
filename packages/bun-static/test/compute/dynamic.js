const one = Math.min(process.argv.length, 1);
const show = x => (Object.is(x, -0) ? "-0" : `${x}:${typeof x}`);
// prettier-ignore
const VALUES = [0, -0, one, -1, 3, 2.5, 2 ** 31 - 1, 2 ** 31, -(2 ** 31), 2 ** 32 - 1, 2 ** 32, 2 ** 53, NaN, "2", `x${one}`, null, undefined, true, { valueOf: () => 2 }, [one]];
// prettier-ignore
const LOOPS = [
  (a, b) => { for (let i = 0; i < 3; i++) a = (a + b) | 0; return a; },
  (a, b) => { for (let i = 0; i < 3; i++) a = a * b - i; return a; },
  (a, b) => { for (let i = 0; i < 3; i++) (a = (a << 5) ^ (b >>> 0)), (b = b >>> 0); return a + b; },
  (a, b, list) => { for (let i = 0; i < 3; i++) b += list[a++]; return show(a) + show(b); },
  (a, b, list) => { for (let i = 0; i < list.length; i++) list[i] = (list[i] + a) % b; return [...list].map(show).join(); },
  (a, b, list) => { let t = 0; for (let i = 0; i < 3; i++) t += list[(a * b) % 3] / 2 + (a < i); return t; },
  (a, b, list) => { for (let i = 0; i < 6; i++) list[i] = i & 1 ? a & 511 : b; return [...list].map(show).join(); },
  (a, b) => { for (let i = 0; i < 4; i++) try { if (--a < 1) throw b; b -= a; } catch (e) { a = e; } return show(a) + show(b); },
  (a, b) => { let t; for (let i = 0; i < 3; i++) if (a !== undefined && typeof b !== "string") t = -a * +b; else if (!a) t = b; return t; },
  (a, b) => { for (let i = 0; i < 3; i++) switch (a) { case 0: case 1: case 2: case 4: case 5: case 6: case 7: case 8: a++; break; default: a -= b; } return a; },
  (a, b, list) => { const o = { x: [a], y: b }; for (let i = 0; i < 3; i++) { const t = o.x; o.x = o.y; o.y = t; b = t * 2; } return b + show(o.y); },
  (a, b) => ((a << b) | (a >>> (32 - b))) * a,
];
const LISTS = [Array, Uint8Array, Uint32Array, Float32Array, Int8Array, Uint8ClampedArray];
for (const loop of LOOPS) {
  for (const a of VALUES) console.log(VALUES.map((b, n) => show(loop(a, b, LISTS[n % 6].of(1, -2, a)))).join());
}
console.log(LOOPS[7](5n, 2n));

function Base() {}
const made = new Base();
const test = (x, C) => {
  try {
    return x instanceof C;
  } catch (error) {
    return error.name;
  }
};
for (const change of [
  () => {},
  () => (Base.prototype = {}),
  () => Object.setPrototypeOf(made, new Proxy({}, { getPrototypeOf: () => Base.prototype })),
  () => (Base.prototype = 1),
  () => Object.setPrototypeOf(Base, { [Symbol.hasInstance]: x => x === 1 }),
])
  (change(), console.log([made, made, 1, [], made].map(x => test(x, Base)).join()));

const above = Object.defineProperty({}, "z", { value: 1, configurable: true });
for (const change of [
  () => {},
  () => {},
  () => (above.y = 1),
  () => delete above.y,
  () => Object.defineProperty(above, "z", { enumerable: true }),
]) {
  const [o, keys] = [
    {
      __proto__: above,
      a: [one],
      b: `b${one}`,
      get c() {
        return this.d;
      },
      d: 4,
    },
    [],
  ];
  (change(), delete o.b, (o.b = 5), delete o.a);
  for (const key in o) keys.push(key + o[key]);
  console.log(keys.join(), o.c);
}

{
  const attempt = f => {
    try {
      return JSON.stringify(f(), (_, x) => (typeof x === "function" ? "f" : (x ?? String(x))));
    } catch (error) {
      return error.name;
    }
  };
  // prettier-ignore
  const DESCRIPTORS = [{}, { value: [one] }, { value: 2, writable: true, configurable: true }, { enumerable: 1 }, { enumerable: null, configurable: true },
    { get() {}, configurable: true }, { set: undefined }, { get: null }, { get() {}, writable: false }, { __proto__: { value: 3 } }, { get value() { return 4; } }];
  for (const first of DESCRIPTORS)
    for (const second of DESCRIPTORS) {
      const define = (o, key) => [first, second].map(d => Object.defineProperty(o, key, d))[0];
      const describe = (o, key) => attempt(() => Object.getOwnPropertyDescriptor(define(o, key), key));
      console.log(
        describe({}, "k" + one),
        describe({ a: 1 }, "a"),
        describe(function () {}, "name"),
      );
    }

  class Box {
    set a(value) {
      this.seen = value;
      this.then?.();
    }
  }
  const put = (o, value) => ((o.a = value), o);
  for (let i = 0; i < 9; i++) {
    const source = { a: [i], b: "b" + i, c: 3 };
    const then = [undefined, () => delete source.b, () => (source.c = [4]), () => source.z.z][i % 4];
    if (i === 6) Object.defineProperty(Box.prototype, "a", { set: undefined });
    if (i === 8) delete Box.prototype.a;
    console.log(
      attempt(() => Object.assign(new Box(), { then }, source)),
      attempt(() => put(new Box(), [i])),
    );
    console.log(
      attempt(() => [Object.entries(source), { c: 0, ...source, ...{ 1: i, a: i } }, Object.hasOwn(source, "b")]),
    );
  }

  const survivor = { text: "kept" + one };
  for (let i = 0; i < 3000; i++) {
    const ring = { survivor, text: survivor.text, own: "text" + i, big: BigInt(i), [Symbol()]: [] };
    ring.next = () => ring;
    if (i % 1000 === 0) survivor[i] = ring;
  }
  console.log(survivor[2000].next().own, survivor[0].survivor.text);
}
