// Lists of every kind and state are popped until they are empty.
"use strict";
const out = [],
  hide = v => [v][JSON.parse("0")],
  pop = a => a.pop(),
  show = a =>
    a.length +
    "[" +
    Array.from({ length: a.length }, (_, i) =>
      i in a ? (Object.is(a[i], -0) ? "-0" : typeof a[i] + a[i]) : "_",
    ).join() +
    "]";
const kinds = {
  doubles: () => JSON.parse("[1.5,2.5]"),
  wholes: () => {
    const a = JSON.parse("[1.5]");
    a.push(2);
    return a;
  },
  zero: () => {
    const a = JSON.parse("[1.5]");
    a.push(-0);
    return a;
  },
  infinite: () => [1.5, Infinity, -Infinity],
  nan: () => [1.5, NaN],
  literal: () => [0.5, 1.5],
  empty: () => {
    const a = JSON.parse("[1.5]");
    a.pop();
    return a;
  },
  frozen: () => Object.freeze([1.5, 2.5]),
  sealed: () => Object.seal([1.5, 2.5]),
  locked: () => Object.defineProperty([1.5, 2.5], "length", { writable: false }),
  far: () => {
    const a = [1.5];
    a[5000] = 2.5;
    return a;
  },
  widened: () => {
    const a = [1.5, 2.5];
    a.push("t");
    a.pop();
    return a;
  },
  heir: () => new (class L extends Array {})(1.5, 2.5),
  shifted: () => {
    const a = Array.from({ length: 40 }, (_, i) => i + 0.5);
    for (let i = 0; i < 37; i++) a.shift();
    return a;
  },
};
for (const [n, k] of Object.entries(kinds)) {
  const a = k();
  for (let i = 0; i < 4; i++) {
    try {
      const r = hide(pop)(a);
      out.push(n + (Object.is(r, -0) ? "-0" : typeof r + r));
    } catch (e) {
      out.push(n + e.name);
    }
  }
  out.push(a.length < 9 ? show(a) : a.length);
  if (n === "literal") out.push(show(k()));
}
console.log(out.join(" "));
