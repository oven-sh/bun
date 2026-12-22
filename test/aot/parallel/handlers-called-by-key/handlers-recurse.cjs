"use strict";
let hits = 0,
  keep = null;
const keys = [
  "num",
  "add",
  "neg",
  "constructor",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "toString",
  "valueOf",
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "__proto__",
  "missing",
];
const spare = { q: 1, v: 2 };
function relink(o) {
  Object.setPrototypeOf(o, {
    missing(n) {
      n.v = "r";
      return 1;
    },
    hasOwnProperty(n) {
      n.w = 2;
      return true;
    },
  });
  return o;
}
function fill(o) {
  o.num = n => n.v;
  o.add = n => n.v + 1;
  o.neg = n => -n.v;
  return o;
}
function late(o) {
  o.missing = n => {
    n.v = "l";
    return 1;
  };
  return o;
}
function define(o) {
  Object.defineProperty(o, "missing", {
    get() {
      hits++;
      return n => {
        n.v = "d";
        return 1;
      };
    },
  });
  return o;
}
const holder = {
  num: n => n.v,
  add: n => (n.d ? visit({ kind: "neg", v: n.v, w: n.w, d: n.d - 1 }) : n.v),
  neg: n => (n.d ? visit({ kind: "add", v: n.v, w: n.w, d: n.d - 1 }) : -n.v),
};
function visit(n) {
  return holder[n.kind](n);
}
function run(from, times) {
  const r = [];
  for (let t = 0; t < times; t++) {
    for (let i = from; i < keys.length; i++) {
      const n = {
        kind: keys[i],
        v: i,
        w: "w",
        d: 3,
        toString() {
          hits++;
          this.v = "eighty";
          return "num";
        },
      };
      const before = n.v;
      let x = 0;
      try {
        x = visit(n);
      } catch (e) {
        r.push("!");
      }
      r.push(typeof x, typeof n.v, n.v === before, typeof n.w, n.kind === keys[i], spare.q + spare.v);
      if (keep) {
        keep.v = null;
        r.push(n.v === null);
        keep = null;
      }
    }
  }
  return r.join();
}
function known(times) {
  let s = 0;
  for (let t = 0; t < times; t++) {
    const n = {
      kind: "num",
      v: t,
      w: "w",
      d: 2,
      toString() {
        hits++;
        this.v = "eighty";
        return "num";
      },
    };
    try {
      s += holder.num(n);
      s += holder.add(n);
      s += holder.neg(n) === undefined ? 1 : 2;
      s += n.v;
      s += n.w.length;
    } catch (e) {
      s += 1000;
    }
  }
  return typeof s + s;
}
console.log(run(0, 2));
console.log(known(9));
console.log(typeof holder.num, typeof holder.add, typeof holder.neg, hits);
console.log(run(3, 1));
console.log(known(5));
