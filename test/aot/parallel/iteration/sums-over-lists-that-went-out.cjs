// Lists that went out are summed, compared and multiplied by for-of: of doubles, whole numbers, both, texts, holes, nothing; they change, have names, another prototype, another iterator; the sum begins as a number, a text, a big integer.
"use strict";
const out = [],
  J = JSON.parse,
  keep = [],
  key = J('["sum","text","times","best","both","grow","cut","break"]');
const T = {
  sum(l) {
    let s = 0;
    for (const x of l) s += x;
    return s;
  },
  text(l) {
    let s = "";
    for (const x of l) s += x;
    return s;
  },
  times(l) {
    let s = 0;
    for (const x of l) s = s + x * 2;
    return s;
  },
  best(l) {
    let b = -1;
    for (const x of l) if (x > b) b = x;
    return b;
  },
  both(l) {
    let s = 0;
    for (let i = 0; i < l.length; i++) s += l[i] * 2;
    for (const x of l) s += x;
    return s;
  },
  grow(l) {
    let s = 0,
      n = 0;
    for (const x of l) {
      s += x;
      if (n++ === 1 && l.length < 9) l.push(0.25, "z");
    }
    return s;
  },
  cut(l) {
    let s = 0;
    for (const x of l) {
      s += x;
      if (l.length > 2) l.length = 2;
    }
    return s;
  },
  break(l) {
    let s = 0;
    for (const x of l) {
      s += x;
      if (s > 3) break;
    }
    return s;
  },
};
const lists = [
  () => [0.5, 1.5, 2.5],
  () => [1, 2, 3],
  () => [1, 0.5],
  () => [1, , 3],
  () => [1.5, , 2.5],
  () => ["a", 1],
  () => [1.5, "b"],
  () => [],
  () => [NaN, -0],
  () => [-0],
  () => [2147483647, 1],
  () => [1n, 2n],
  () => [null, undefined, true],
  () => [
    {
      valueOf() {
        out.push("v");
        return 2;
      },
    },
    1,
  ],
  () => Object.assign([1, 2], { foo: 1 }),
  () => Object.setPrototypeOf([1, 2], { __proto__: Array.prototype, 5: 1 }),
  () =>
    Object.assign([1, 2], {
      *[Symbol.iterator]() {
        yield 7.5;
      },
    }),
  () => Object.freeze([1, 2]),
  () => new Float64Array([0.5]),
  () => new Set([1, 2.5]),
  () => "12",
  () => J("[1.5,2]"),
];
for (let r = 0; r < 40; r++) {
  out.length = 0;
  for (const k of key)
    for (const f of lists) {
      const l = f();
      keep[0] = l;
      globalThis.kept = keep;
      try {
        const y = T[k](l);
        out.push(Object.is(y, -0) ? "-0" : typeof y + String(y));
      } catch (e) {
        out.push(e.name);
      }
    }
}
console.log(out.join("|"));
const list = [];
for (let i = 0; i < 64; i++) list.push(i * 3 + 0.5);
if (process.argv.length > 99) console.log(list);
function f(t) {
  let s = t & 1;
  for (let i = 0; i < list.length; i++) s += list[i] * 2;
  for (const x of list) s += x;
  return s;
}
let a = 0;
for (let t = 0; t < 99; t++) {
  if (t === 40) list[3] = "q";
  if (t === 60) list[3] = 4;
  if (t === 70) delete list[5];
  if (t === 80) list.x = 1;
  a += String(f(t)).length;
}
console.log(a);
