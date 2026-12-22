// Two to four values are pushed at once onto frozen, sealed, locked, shared, sparse and foreign lists.
"use strict";
const out = [],
  hide = v => [v][JSON.parse("0")],
  two = (a, x, y) => a.push(x, y),
  three = (a, x, y, z) => a.push(x, y, z),
  four = (a, x, y, z, w) => a.push(x, y, z, w),
  show = a =>
    a.length +
    "[" +
    Array.from({ length: Math.min(a.length, 24) }, (_, i) =>
      i in a ? typeof a[i] + String(a[i]?.v ?? (Object.is(a[i], -0) ? "-0" : a[i])) : "_",
    ).join() +
    "]";
const k = {
  frozen: () => Object.freeze([1]),
  sealed: () => Object.seal([1]),
  closed: () => Object.preventExtensions([1]),
  locked: () => Object.defineProperty([1], "length", { writable: false }),
  literal: () => [9, 8],
  holes: () => [1, , 3],
  far: () => {
    const a = [1];
    a[5000] = 2;
    return a;
  },
  heir: () => new (class L extends Array {})(1, 2),
  own: () =>
    Object.assign([1], {
      push(...r) {
        return "own" + r.length;
      },
    }),
  like: () => ({ length: 2, push: Array.prototype.push }),
};
for (const [n, g] of Object.entries(k))
  for (const f of [two, three, four]) {
    const a = g();
    try {
      out.push(n + hide(f)(a, 1, 2, 3, 4));
    } catch (e) {
      out.push(n + e.name);
    }
    out.push(a.length < 20 ? show(a) : a.length);
  }
const above = Object.create(Array.prototype, {
    1: {
      set() {
        out.push("set");
      },
      configurable: true,
    },
  }),
  b = Object.setPrototypeOf([0], above);
try {
  out.push(hide(two)(b, 1, 2));
} catch (e) {
  out.push(e.name);
}
out.push(b.length);
let h = 7;
for (const x of out) for (const c of String(x)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
console.log(out.length, h, out.slice(0, 30).join("|"));
