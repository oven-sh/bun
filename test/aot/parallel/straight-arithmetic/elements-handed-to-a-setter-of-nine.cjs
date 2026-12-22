// STATISTIC: ArraysGuardedForReads >= 1
// Elements of one list are read in a row under written places and handed on to a call that takes them all: the list is asked once whether it holds fractions, and the call is made behind that. Lists that hold whole numbers till their first fraction, lists of anything, callees that keep, join, throw or change the list.
"use strict";
class Dial {
  constructor() {
    this.marks = [0, 0, 0, 0, 0, 0];
  }
  set(a, b, c, d, e, f) {
    const m = this.marks;
    m[4] = e;
    m[0] = a;
    m[5] = f;
    m[2] = c;
    m[1] = b;
    m[3] = d;
    return this;
  }
}
Dial.prototype.turned = function (o) {
  const s = o.marks;
  return this.set(s[5], s[0], s[1], s[2], s[3], s[4]);
};
Dial.prototype.thinned = function (o) {
  const s = o.marks;
  this.set(s[0], s[2], s[4], s[0], s[2], s[4]);
  return this.marks.length;
};
Dial.prototype.mixed = function (o, p) {
  const s = o.marks,
    t = p.marks;
  return this.set(s[0], t[1], s[2], t[3], s[4], t[5]);
};
function handed(list, f) {
  return f(list[0], list[1], list[2], list[3]);
}
function made(list) {
  return new Point(list[3], list[1], list[2], list[0]);
}
function Point(w, x, y, z) {
  this.w = w;
  this.x = x;
  this.y = y;
  this.z = z;
}
Point.prototype.put = function (list) {
  list[0] = this.w;
  list[2] = this.y;
  return this.put2(list[1], list[2], list[3]);
};
Point.prototype.put2 = function (a, b, c) {
  this.x = a;
  this.y = b;
  this.z = c;
  return this;
};
function every(dials, turns) {
  const out = new Dial();
  for (let i = 0; i < turns; i++) {
    const d = dials[i % dials.length];
    out.turned(d);
    if (i & 1) out.mixed(out, d);
    else out.thinned(d);
  }
  return out.marks;
}
const show = v =>
    Object.is(v, -0)
      ? "-0"
      : typeof v === "number" || typeof v === "undefined"
        ? String(v)
        : typeof v + ":" + String(v),
  told = run => {
    try {
      const v = run();
      return Array.isArray(v)
        ? v.map(show).join()
        : v instanceof Dial
          ? v.marks.map(show).join()
          : v instanceof Point
            ? [v.w, v.x, v.y, v.z].map(show).join()
            : show(v);
    } catch (error) {
      return error.constructor.name;
    }
  };
const dial = (...m) => {
    const d = new Dial();
    d.marks = m;
    return d;
  },
  join = (...all) => all.map(show).join("/"),
  add = (a, b, c, d) => a + b + c + d;
for (let k = 0; k < 150; k++) {
  const a = dial(1, 2, 3, 4, 5, 6),
    b = dial(0.5, k / 4, 2, 3.25, 4, k);
  every([a, b], 4);
  handed(k & 1 ? a.marks : b.marks, add);
  made(b.marks);
  new Point(1, 2.5, 3, 4).put(b.marks);
}
const lists = {
  counts: [1, 2, 3, 4, 5, 6],
  parts: [0.5, 1, 1.5, 2, 2.5, 3],
  late: [1, 2, 3, 4, 5, 6.5],
  holes: [1.5, , 2.5, , 3, 4],
  short: [7.5, 8],
  none: [],
  texts: ["a", 1.5, "b", 2, 3, 4],
  zero: [-0, 0, -0, 0.5, -0, 0],
  nan: [NaN, Infinity, -Infinity, 1, 2, 3],
  wide: [2 ** 31, -(2 ** 31) - 1, 2 ** 53, 1e300, 5e-324, 1],
  anything: [null, undefined, true, 4n, Symbol.iterator.description, 6],
  view: new Float32Array([0.1, 1, 2, 3, 4, 5]),
  frozen: Object.freeze([1.5, 2, 3, 4, 5, 6]),
  far: Object.assign([0.5, 1, 2, 3, 4, 5], { 700: 1 }),
  record: { 0: 1, 3: 2.5, length: 4 },
  word: "abcdef",
};
for (const name of Object.keys(lists)) {
  const d = new Dial();
  d.marks = lists[name];
  console.log(
    name,
    told(() => new Dial().turned(d)),
    told(() => new Dial().thinned(d)),
    told(() => new Dial().mixed(d, dial(9, 8, 7, 6, 5, 4))),
    told(() => handed(lists[name], join)),
    told(() => handed(lists[name], add)),
    told(() => made(lists[name])),
    told(() => every([dial(1, 2, 3, 4, 5, 6), d], 5)),
  );
}
const own = dial(1.5, 2.5, 3.5, 4.5, 5.5, 6.5);
console.log(
  told(() => own.turned(own)),
  told(() => own.mixed(own, own)),
  told(() => own.thinned(own)),
  told(() => new Point(1, 2, 3, 4).put(Object.freeze([1, 2]))),
  told(() => handed(null, add)),
  told(() => handed([1, 2, 3, 4], null)),
);
let order = "";
const list = [0.5, 1.5, 2.5, 3.5];
Object.defineProperty(list, 2, {
  get() {
    order += "g";
    list.length = 3;
    return 9;
  },
  configurable: true,
});
console.log(
  told(() => handed(list, join)),
  order,
  told(() =>
    handed([1, 2, 3, 4.5], (...a) => {
      throw new RangeError(a.join());
    }),
  ),
);
Dial.prototype.set = function (...all) {
  this.marks = all.reverse();
  return this;
};
console.log(
  told(() => new Dial().turned(dial(1, 2, 3, 4, 5, 6.5))),
  told(() => every([dial(0.5, 1, 2, 3, 4, 5)], 3)),
);
delete Dial.prototype.set;
console.log(told(() => new Dial().turned(own)));
const bare = new Dial();
bare.set = 5;
console.log(told(() => bare.turned(own)));
