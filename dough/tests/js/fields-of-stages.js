// What plaits do with objects that copies have made to fit.
class Point {
  constructor(x, y, n, on, next) {
    this.x = x;
    this.y = y;
    this.n = n;
    this.on = on;
    this.next = next;
  }
}
class Heavy extends Point {
  constructor(x, y, n, on, next) {
    super(x, y, n, on, next);
    this.mass = x * 2;
  }
}
class Other {
  constructor(n, x) {
    this.tag = "other";
    this.n = n;
    this.x = x;
  }
}
const make = [i => new Point(i + 0.5, -i - 0.25, i, i % 2 === 0, null), i => new Heavy(i + 0.5, 0.75, i, true, null), i => new Other(i, i + 0.125), i => ({ x: i + 0.5, n: i, on: false })];
const list = (kinds, count) => Array.from({ length: count }, (_, i) => make[kinds[i % kinds.length]](i));
const show = o => JSON.stringify(o, (k, v) => (Object.is(v, -0) ? "-0" : typeof v === "number" && !isFinite(v) ? String(v) : v === undefined ? "undefined" : v));

const readers = () => [o => o.x, o => o.n, o => o.on, o => o.next, o => o.x * o.n + (o.on ? 1 : 0), o => [o.x, o.n, o.x].length + o.n];
const writers = () => [(o, v) => void (o.x = v), (o, v) => void (o.n = v), (o, v) => void (o.on = v), (o, v) => void (o.next = v), (o, v) => ((o.x += v), o.x), (o, v) => (o.n++, o.n), (o, v) => ((o.on = !o.on), o.on), (o, v) => ((o.n = o.n * 3), o.n)];
const usual = [1.5, 7, true, null, 0.25, 0, 0, 0];
const odd = [NaN, -0, Infinity, 2 ** 31, -(2 ** 31), 1e300, "text", undefined, null, true, false, 3, 2.5, {}, 10n];
const mishaps = [
  o => o,
  o => Object.freeze(o),
  o => (delete o.x, o),
  o => (delete o.n, o),
  o => Object.defineProperty(o, "x", { writable: false }),
  o => Object.defineProperty(o, "n", { get: () => 41, set() {}, configurable: true }),
  o => ((o.more = 1), o),
  o => Object.setPrototypeOf(o, { x: 9, n: 8 }),
  o => Object.create(o),
  o => new Proxy(o, {}),
  o => 5,
  o => "text",
  o => null,
  o => undefined,
  o => [o],
];
const attempt = f => {
  try {
    return show(f());
  } catch (e) {
    return e.name;
  }
};

let sum = 0;
const digest = text => {
  for (let i = 0; i < text.length; i++) sum = (sum * 31 + text.charCodeAt(i)) % 1000000007;
};
BigInt.prototype.toJSON = function () {
  return this + "n";
};
for (const kinds of [[0], [1], [0, 1], [0, 2], [0, 1, 2], [0, 1, 2, 3], [3]]) {
  for (const mishap of mishaps) {
    const [reads, writes, all] = [readers(), writers(), list(kinds, 24)];
    for (let round = 0; round < 12; round++) {
      for (const o of all) {
        for (const read of reads) digest(String(read(o)));
        for (const [k, write] of writes.entries()) write(o, usual[k]);
      }
    }
    for (const kind of kinds) {
      for (const read of reads) digest(attempt(() => read(mishap(make[kind](3)))));
      for (const write of writes) {
        for (const v of odd) {
          const o = make[kind](4), it = mishap(o);
          digest(attempt(() => write(it, v)) + show(o));
        }
      }
    }
    digest(show(all));
  }
  console.log(kinds.join(), sum);
}

function orbit(all, rounds) {
  let e = 0;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < all.length; i++) {
      const o = all[i], to = o.next;
      o.x += to.x * 1e-3;
      to.n = (to.n + o.n) & 1023;
      o.on = to.on !== o.on;
      if (r === rounds - 2 && i === 5) (o.x = "1"), (to.n = 0.5);
      e += o.x * 0.5 + to.n + (o.on ? 1 : 0);
    }
  }
  return e;
}
const ring = list([0, 1], 16);
for (const [i, o] of ring.entries()) o.next = ring[(i + 1) % ring.length];
console.log(orbit(ring, 20000).toFixed(3));

function growing(count) {
  let s = 0;
  class Late {
    constructor(i) {
      this.a = i;
      s += look(this);
      this.b = i + 0.5;
      s += look(this);
    }
  }
  const look = o => o.a + (o.b ?? 0);
  for (let i = 0; i < count; i++) new Late(i);
  return s;
}
console.log(growing(5000), growing(5000));
