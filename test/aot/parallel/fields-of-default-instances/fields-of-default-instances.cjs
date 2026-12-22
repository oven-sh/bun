// Constructors keep parameters whose defaults are instances; the fields get heirs, other classes, records, proxies and primitives too.
const LOG = [];
function show(v) {
  return Object.is(v, -0)
    ? "-0"
    : typeof v === "symbol"
      ? "symbol"
      : typeof v === "function"
        ? "function"
        : v === null || typeof v !== "object"
          ? String(v)
          : Array.isArray(v)
            ? "[" + v.map(show) + "]"
            : v.constructor
              ? v.constructor.name
              : "bare";
}
class K0 {
  constructor(c_ = [1, 2.5], a_ = 1.5, d_ = "t") {
    if (c_ !== 7) this.c = c_;
    else this.c = null;
    this.a = a_;
    this.d = d_;
    K0.prototype.isK0 = true;
  }
  p(x) {
    return [this.d.b, this.d.isK0, this.d instanceof K0];
  }
  m(x) {
    return this.c.b;
  }
  n(x) {
    return this.a.a.b;
  }
}
class K1 {
  constructor(b_ = new K0(), a_ = new K0()) {
    this.b = b_;
    this.a = a_;
    K1.prototype.isK1 = true;
  }
  n(x) {
    return this.a.n(x);
  }
  m(x) {
    let s = 0;
    for (let i = 0; i < 3; i++) s += +(this.b.b || 1) * i;
    return s;
  }
  p(x) {
    return this.a.a.d;
  }
}
class K2 extends K0 {
  constructor(b_ = new K0(), d_ = { a: 1, b: 2 }, a_ = 1.5) {
    super();
    this.b = b_;
    this.d = d_;
    this.a = a_;
  }
  m(x) {
    return this.d.c;
  }
}
globalThis.KEEP = [K0, K1, K2, show, LOG];
let R = 749976395;
function rnd(n) {
  R = (Math.imul(R, 1103515245) + 12345) & 0x7fffffff;
  return (R >> 8) % n;
}
const CLASSES = [K0, K1, K2];
function value(d) {
  switch (rnd(16)) {
    case 0:
      return null;
    case 1:
      return 0;
    case 2:
      return -0;
    case 3:
      return "s";
    case 4:
      return 2.5;
    case 5:
      return [1, 2];
    case 6:
      return {
        a: 1,
        b: "x",
        m() {
          return 5;
        },
        n: 3,
      };
    case 7:
      return new Proxy(
        { a: 2 },
        {
          get(t, k) {
            if (typeof k === "string") LOG.push("p " + k);
            return t[k];
          },
          set(t, k, v) {
            LOG.push("ps " + String(k));
            t[k] = v;
            return true;
          },
        },
      );
    case 8:
      return 5n;
    case 9: {
      const o = make(d + 1);
      if (o && typeof o === "object")
        Object.defineProperty(o, "a", {
          get() {
            LOG.push("own a");
            return 9;
          },
          set(v) {
            LOG.push("set a " + show(v));
          },
          configurable: true,
        });
      return o;
    }
    case 10: {
      const o = make(d + 1);
      if (o && typeof o === "object") delete o.b;
      return o;
    }
    case 11:
      return Object.freeze(make(d + 1));
    case 12: {
      const o = make(d + 1);
      if (o && typeof o === "object") Object.setPrototypeOf(o, CLASSES[rnd(CLASSES.length)].prototype);
      return o;
    }
    default:
      return d > 2 ? undefined : make(d + 1);
  }
}
function make(d) {
  const K = CLASSES[rnd(CLASSES.length)];
  switch (rnd(4)) {
    case 0:
      return new K();
    case 1:
      return new K(value(d));
    case 2:
      return new K(undefined, value(d));
    default:
      return new K(value(d), value(d), value(d));
  }
}
function use(o, x) {
  const r = [];
  for (const m of ["m", "n", "p"]) {
    try {
      const f = o[m];
      r.push(show(typeof f === "function" ? o[m](x) : f));
    } catch (e) {
      r.push(e.name);
    }
  }
  for (const f of ["a", "b", "c", "d"]) {
    try {
      r.push(show(o[f]), show(o[f]?.a), show(o[f]?.m?.(x)));
    } catch (e) {
      r.push(e.name);
    }
  }
  return r.join();
}
const lines = [];
let hash = 0;
for (let i = 0; i < 260; i++) {
  LOG.length = 0;
  let o, x;
  try {
    o = rnd(3) ? new CLASSES[rnd(CLASSES.length)]() : make(0);
    x = value(0);
  } catch (e) {
    lines.push(i + " " + e.name);
    continue;
  }
  lines.push(i + " " + show(o) + " " + use(o, x) + " | " + LOG.join(";"));
  if (i === 200) {
    for (const K of CLASSES) {
      const f = K.prototype.m;
      if (f) K.prototype.n ??= f;
    }
    CLASSES[0].prototype.m = function (x) {
      return "late " + show(x);
    };
  }
}
for (const l of lines) for (let j = 0; j < l.length; j++) hash = (Math.imul(hash, 31) + l.charCodeAt(j)) | 0;
console.log("hash", hash, lines.length);
console.log(lines.join("\n"));
