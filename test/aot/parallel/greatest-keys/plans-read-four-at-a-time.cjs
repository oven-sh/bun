// Plans are read under p, p + 1, p + 2 and p + 3 and under keys that may be negative: inside of them, across their ends and past them; lists are filled to the bound of their loop.
"use strict";
const show = v => (v === undefined ? "_" : Object.is(v, -0) ? "-0" : String(v));
function fours(plan, n) {
  let out = 0;
  for (let p = 0; p < n; p += 4) out = (out * 3 + (plan[p] ^ plan[p + 1]) + (plan[p + 2] & plan[p + 3])) | 0;
  return out;
}
function backFours(plan, from) {
  let out = "";
  for (let p = from; p > -5; p -= 4)
    out += show(plan[p]) + show(plan[p + 1]) + show(plan[p + 2]) + show(plan[p + 3]) + ",";
  return out;
}
function rounds(plan, words, turns) {
  let a = words[0],
    b = words[1],
    p = 2;
  for (let t = 0; t < turns; t++) {
    const c = ((a << 3) ^ plan[p]) + ((b >>> 2) ^ plan[p + 1]);
    b = (a + plan[p + 2]) | 0;
    a = (c ^ plan[p + 3]) | 0;
    p += 4;
  }
  return a + "/" + b + "/" + p;
}
function filled(n, f) {
  const plan = [];
  for (let i = 0; i < n; i += 4) {
    plan[i] = f(i);
    plan[i + 1] = f(i + 1);
    plan[i + 2] = f(i) ^ 5;
    plan[i + 3] = plan[i] + plan[i + 1];
  }
  return plan;
}
function behind(plan, n, off) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const one = plan[i - off],
      other = plan[i - off + 1];
    if (one !== undefined) sum += one;
    if (other === undefined) sum += 1000;
  }
  return show(sum);
}
function grown(plan, n) {
  for (let i = plan.length; i < n; i++) plan[i] = (plan[i - 1] | 0) + (plan[i - 4] | 0) + 1;
  return plan;
}
const makers = [
  n => filled(n, i => i * 7),
  n => Int32Array.from(filled(n, i => i * 5)),
  n => filled(n, i => i / 2),
  n => Array.from({ length: n }, (_, i) => (i % 5 ? i : "t" + i)),
  n => {
    const p = filled(n, i => i);
    delete p[3];
    delete p[n - 1];
    return p;
  },
  n => Uint8Array.from(filled(n, i => i * 9)),
];
for (let k = 0; k < 60; k++) {
  const plan = makers[k % 6](24);
  fours(plan, 24);
  rounds(plan, [k, 3], 5);
  behind(plan, 20, 2);
  filled(16, i => i + k);
  backFours(plan, 12);
  grown([1, 2], 12);
}
for (const make of makers)
  for (const n of [4, 8, 23]) {
    const plan = make(n);
    console.log(
      n,
      plan.length,
      fours(plan, n),
      fours(plan, n + 4),
      fours(plan, 0),
      rounds(plan, [1, 2], n >> 2),
      rounds(plan, [-1, 7], (n >> 2) + 1),
      behind(plan, n, 0),
      behind(plan, n + 1, 1),
      behind(plan, n, 5),
      behind(plan, 3, -2),
    );
    console.log(backFours(plan, n - 4), backFours(plan, n - 1), backFours(plan, n + 1));
  }
console.log(
  filled(0, i => i).length,
  filled(5, i => i).join(),
  filled(9, i => i * 1.5)
    .map(show)
    .join(),
  grown([], 9).join(),
  grown([1, 2, 3], 10).join(),
  grown(Object.assign([], { length: 3 }), 6)
    .map(show)
    .join(),
);
const named = filled(8, i => i);
named[-1] = 50;
named[-3] = "n";
named["-2"] = 0.5;
console.log(backFours(named, 4), behind(named, 4, 1), behind(named, 5, 3));
let asked = 0;
const watched = Object.defineProperty(
  filled(12, i => i),
  6,
  {
    get() {
      asked++;
      watched.length = 10;
      return 6;
    },
  },
);
console.log(fours(watched, 12), asked, watched.length, rounds(watched, [1, 2], 3), asked);
for (const bad of [null, "0123456789", { 0: 1, 2: 5 }]) {
  try {
    console.log(fours(bad, 8), rounds(bad, [1, 2], 2));
  } catch (error) {
    console.log(error.constructor.name);
  }
}
