// Every value is pushed onto and popped off lists of every kind and state that nobody proves.
"use strict";
const out = [],
  hide = v => [v][JSON.parse("0")],
  push = (a, v) => a.push(v),
  pop = a => a.pop(),
  show = a =>
    a.length +
    "[" +
    Array.from({ length: Math.min(a.length, 40) }, (_, i) =>
      i in a ? typeof a[i] + String(a[i]?.v ?? (Object.is(a[i], -0) ? "-0" : a[i])) : "_",
    ).join() +
    "]";
const kinds = {
  none: () => [],
  ints: () => JSON.parse("[1,2,3]"),
  texts: () => JSON.parse('["a","b"]'),
  doubles: () => JSON.parse("[1.5,2.5]"),
  mixed: () => JSON.parse('[1,"b",null]'),
  literal: () => [9, 8, 7],
  holes: () => [1, , 3],
  holeAtEnd: () => {
    const a = [1, 2];
    a.length = 4;
    return a;
  },
  holesAlone: () => new Array(3),
  far: () => {
    const a = [1];
    a[4000] = 2;
    return a;
  },
  full: () => {
    const a = [];
    for (let i = 0; i < 4; i++) a.push(i);
    return a;
  },
  frozen: () => Object.freeze([1, 2]),
  sealed: () => Object.seal([1, 2]),
  closed: () => Object.preventExtensions([1, 2]),
  locked: () => Object.defineProperty([1, 2], "length", { writable: false }),
  stuck: () => Object.defineProperty([1, 2], 1, { configurable: false }),
  getter: () =>
    Object.defineProperty([1, 2], 1, {
      get() {
        return "g";
      },
      configurable: true,
    }),
  heir: () => new (class L extends Array {})(1, 2, 3),
  other: () => Object.setPrototypeOf([1, 2], Object.create(Array.prototype)),
  ownPush: () =>
    Object.assign([1, 2], {
      push(v) {
        return "own" + v;
      },
    }),
  like: () => ({ length: 1, 0: "x", push: Array.prototype.push, pop: Array.prototype.pop }),
};
const values = [1, -0, 1.5, NaN, 2 ** 31, "t", null, undefined, true, 2n, Symbol.iterator.toString(), { v: 7 }, [1]];
for (const [n, k] of Object.entries(kinds))
  for (const v of values) {
    const a = k();
    for (let i = 0; i < 3; i++) {
      try {
        out.push(String(hide(push)(a, v)));
      } catch (e) {
        out.push(n + e.name);
      }
    }
    out.push(show(a));
    for (let i = 0; i < 2; i++) {
      try {
        const r = hide(pop)(a);
        out.push(typeof r + String(r?.v ?? r));
      } catch (e) {
        out.push(n + e.name);
      }
    }
    out.push(show(a));
  }
const kept = [];
for (let i = 0; i < 30000; i++) {
  const l = (kept[i & 63] ??= JSON.parse("[]"));
  hide(push)(l, { v: i });
  if (l.length > 6) {
    const r = hide(pop)(l);
    if (r.v !== i) out.push("LOST" + i);
  }
}
out.push(kept.reduce((s, l) => s + l.reduce((q, o) => q + o.v, 0), 0));
const a = kinds.ints();
for (let i = 0; i < 200; i++) hide(push)(a, i);
a.length = 3;
hide(push)(a, 5);
out.push(show(a), a.length);
a.length = 6;
out.push(show(a));
let h = 7;
for (const x of out) for (const c of String(x)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
console.log(out.length, h, out.slice(0, 40).join("|"));
