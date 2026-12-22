// Parameters are read by names of one hierarchy, the fields of its base and the flags of its heirs, and get heirs, other classes, records, proxies and primitives.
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
class Base {
  constructor(o) {
    this.visible = 0;
    this.layers = "t";
    this.order = 2 ** 31;
    this.parent = 2 ** 31;
    if (o) this.order = o;
  }
  test(m) {
    return this.layers === m;
  }
  size() {
    return this.order;
  }
  get world() {
    LOG.push("world");
    return this.matrix;
  }
}
class H0 extends Base {
  constructor(o) {
    super(o);
    this.isH0 = true;
    this.onlyH0 = "t";
    this.shared = null;
  }
  size() {
    return super.size() + 1;
  }
}
class H1 extends H0 {
  constructor(o) {
    super(o);
    this.isH1 = true;
    this.onlyH1 = 1.5;
  }
  own(x) {
    return this.onlyH1;
  }
}
class H2 extends H1 {
  constructor(o) {
    super(o);
    this.isH2 = true;
    this.onlyH2 = { z: 1 };
    this.shared = undefined;
  }
  get late() {
    return this.shared;
  }
}
class H3 extends Base {
  constructor(o) {
    super(o);
    this.isH3 = true;
    this.onlyH3 = 2 ** 31;
  }
  get late() {
    return this.shared;
  }
}
class Other {
  constructor() {
    this.visible = 7;
    this.other = 1;
    this.isOther = true;
  }
  test() {
    return "other";
  }
}
function f0(o, p, x) {
  const r = [];
  r.push(o.size ? o.size() : -1);
  r.push(o.visible);
  r.push(p.size ? p.size() : -1);
  r.push(o.parent);
  p.order = x;
  r.push((o.parent | 0) + (o.order | 0));
  if (o.layers === true) r.push(1);
  else if (o.onlyH3) r.push(2);
  r.push((o.layers | 0) + (o.order | 0));
  change(o, p, x);
  r.push(o.layers);
  r.push(o.size ? o.size() : -1);
  o.order = x;
  r.push((p.visible | 0) + (p.order | 0));
  r.push((o.parent | 0) + (o.order | 0));
  if (o.parent) r.push(o.world);
  r.push((p.parent | 0) + (p.order | 0));
  return r;
}
function f1(o, p, x) {
  const r = [];
  r.push(o.shared !== undefined);
  r.push(o.test(o.layers));
  r.push(o.size ? o.size() : -1);
  if (o.onlyH0) r.push(o.late);
  o.layers = x;
  if (o.order === true) r.push(1);
  else if (o.isH0) r.push(2);
  change(o, p, x);
  if (o.parent) r.push(o.shared);
  r.push(o.test(o.layers));
  r.push(o.parent);
  return r;
}
function f2(o, p, x) {
  const r = [];
  if (o.visible) r.push(o.order);
  r.push((o.layers | 0) + (o.order | 0));
  r.push(p.layers);
  if (o.nothing === true) r.push(1);
  else if (o.layers) r.push(2);
  change(o, p, x);
  r.push(o.test(o.layers));
  if (p.layers) r.push(p.onlyH2);
  r.push(o.size ? o.size() : -1);
  if (o.visible) r.push(o.onlyH3);
  r.push(o.layers !== undefined);
  r.push(o.test(o.layers));
  change(o, p, x);
  return r;
}
function f3(o, p, x) {
  const r = [];
  r.push(o.world !== undefined);
  r.push(o.size ? o.size() : -1);
  o.visible = x;
  if (o.shared === true) r.push(1);
  else if (o.late) r.push(2);
  change(o, p, x);
  r.push(p.size ? p.size() : -1);
  r.push(o.size ? o.size() : -1);
  change(o, p, x);
  r.push(p.visible);
  r.push((o.layers | 0) + (o.order | 0));
  return r;
}
function f4(o, p, x) {
  const r = [];
  r.push(o.test(o.layers));
  r.push(o.parent !== undefined);
  r.push(o.onlyH3 !== undefined);
  change(o, p, x);
  r.push(o.test(o.layers));
  if (o.onlyH1 === true) r.push(1);
  else if (o.shared) r.push(2);
  r.push(o.layers);
  if (o.onlyH0) r.push(o.visible);
  r.push((o.layers | 0) + (o.order | 0));
  r.push(o.size ? o.size() : -1);
  change(o, p, x);
  o.layers = x;
  return r;
}
let R = 407166943;
function rnd(n) {
  R = (Math.imul(R, 1103515245) + 12345) & 0x7fffffff;
  return (R >> 8) % n;
}
const HEIRS = [H0, H1, H2, H3],
  FS = [f0, f1, f2, f3, f4],
  NAMES = [
    "visible",
    "layers",
    "order",
    "parent",
    "onlyH0",
    "isH0",
    "shared",
    "onlyH1",
    "isH1",
    "onlyH2",
    "isH2",
    "shared",
    "onlyH3",
    "isH3",
    "late",
    "world",
    "nothing",
  ];
globalThis.KEEP = [HEIRS, Base, Other, FS, show];
let depth = 0;
function change(o, p, x) {
  if (rnd(40)) return;
  const t = rnd(2) ? o : p;
  if (!t || typeof t !== "object") return;
  const n = NAMES[rnd(NAMES.length)];
  switch (rnd(5)) {
    case 0:
      delete t[n];
      break;
    case 1:
      t[n] = x;
      break;
    case 2:
      try {
        Object.defineProperty(t, n, {
          get() {
            LOG.push("g " + n);
            return 3;
          },
          set(v) {
            LOG.push("s " + n);
          },
          configurable: true,
        });
      } catch (e) {
        LOG.push(e.name);
      }
      break;
    case 3:
      Object.freeze(t);
      break;
    default:
      try {
        Object.setPrototypeOf(t, rnd(2) ? Other.prototype : Base.prototype);
      } catch (e) {
        LOG.push(e.name);
      }
  }
}
function value() {
  switch (rnd(18)) {
    case 0:
      return null;
    case 1:
      return undefined;
    case 2:
      return 5;
    case 3:
      return "text";
    case 4:
      return new Other();
    case 5:
      return { visible: 1, layers: 2, order: 3.5, parent: null, matrix: [1] };
    case 6:
      return new Proxy(
        { layers: 2 },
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
    case 7: {
      const o = new HEIRS[rnd(HEIRS.length)](2);
      delete o[NAMES[rnd(NAMES.length)]];
      return o;
    }
    case 8: {
      const o = new HEIRS[rnd(HEIRS.length)]();
      o.late = 4;
      o.nothing = 1;
      return o;
    }
    case 9:
      return Object.freeze(new HEIRS[rnd(HEIRS.length)](1));
    case 10:
      return Object.create(new HEIRS[0](3));
    default:
      return rnd(5) ? new HEIRS[rnd(HEIRS.length)](rnd(9)) : new Base();
  }
}
const lines = [];
let hash = 0;
for (let i = 0; i < 300; i++) {
  for (const f of FS) {
    LOG.length = 0;
    const o = value(),
      p = rnd(3) ? value() : o,
      x = value();
    let r;
    try {
      r = f(o, p, x).map(show).join();
    } catch (e) {
      r = e.name;
    }
    lines.push(i + " " + r + " | " + LOG.join(";"));
  }
  if (i === 150) {
    HEIRS[0].prototype.shared = "above";
    Base.prototype.nothing = 9;
  }
  if (i === 200) delete Base.prototype.nothing;
  if (i === 230)
    Base.prototype.test = function () {
      return "new test";
    };
}
for (const l of lines) for (let j = 0; j < l.length; j++) hash = (Math.imul(hash, 31) + l.charCodeAt(j)) | 0;
console.log("hash", hash, lines.length);
console.log(lines.join("\n"));
