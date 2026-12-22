// Lists of every kind: a loop too long to be written out hands elements of lists to small functions that only calculate with what they are handed: a place that was left out leaves the turn, so what is handed on is a number. Lists of every kind, functions that are replaced, loops that store into the list they read.
"use strict";
function blended(a, b, c, k) {
  const l = 2 - k;
  return a * l + b * k * l - (c * k) / 4 + a * b * 0.125;
}
function offset(low, high, at) {
  return ((at - low) / (high - low + 1)) * 100;
}
function leaning(a, b) {
  return a > b ? a - b * 0.5 : b * 2 - a;
}
function along(list, out, n) {
  for (let i = 0; i + 2 < n; i++) {
    const k = (i & 7) / 8;
    const v = blended(list[i], list[i + 1], list[i + 2], k);
    const w = offset(list[i], list[i + 2], v);
    const u = leaning(v, w);
    const t = leaning(list[i + 1], u) + offset(u, v, list[i]);
    out[i] = t + blended(w, u, v, k) - leaning(list[i], list[i + 2]);
    if (out[i] > 1e6) out[i] = 1e6;
    else if (out[i] < -1e6) out[i] = -1e6;
  }
  return out;
}
function woven(p, q, r, s, out) {
  for (let i = 0; i < out.length; i++) {
    const v = blended(p[i], q[i], 0.5, 0.25),
      w = offset(r[i], s[i], v),
      u = leaning(v, w);
    out[i] =
      u +
      offset(v, u, 3) * 1e-2 -
      blended(w, u, v, 0.125) * 1e-3 +
      leaning(w, 2) * 0.5 -
      blended(u, w, 1, 0.75) * 1e-4 +
      offset(u, w, v) * 1e-5 +
      leaning(u * 0.5, w) -
      blended(v, v, u, 0.5) * 1e-3;
  }
  return out;
}
function total(list, others) {
  let sum = 0,
    most = 0;
  for (let i = 0; i < list.length; i++) {
    const a = list[i],
      b = others[i];
    sum += blended(a, b, a, 0.5) + offset(a, b, i) - leaning(b, a) + blended(b, a, i, 0.25) * 0.5;
    const m = leaning(a, sum) + offset(b, sum, a) + leaning(i, b);
    if (m > most) most = m;
    sum = sum % 1000;
  }
  return [sum, most];
}
function inPlace(list) {
  for (let i = 1; i < list.length; i++) {
    list[i] =
      blended(list[i - 1], list[i], list[i - 1], 0.25) -
      leaning(list[i], list[i - 1]) +
      offset(list[i], list[i - 1], 3) * 1e-2;
    list[i - 1] = leaning(list[i], list[i - 1]) * 0.5 + blended(list[i], list[i - 1], 1, 0.5) * 1e-2;
  }
  return list;
}
const round = v =>
    Array.isArray(v) || ArrayBuffer.isView(v)
      ? Array.from(v, round).join(",")
      : typeof v === "number"
        ? Object.is(v, -0)
          ? "-0"
          : String(+v.toPrecision(9))
        : typeof v + " " + String(v),
  told = run => {
    try {
      return round(run());
    } catch (error) {
      return error.constructor.name;
    }
  };
const counts = n => Array.from({ length: n }, (_, i) => (i * 7) % 11),
  parts = n => Array.from({ length: n }, (_, i) => i / 3 - 1),
  but = (list, at, v) => {
    if (v === undefined) delete list[at];
    else list[at] = v;
    return list;
  };
for (let k = 0; k < 150; k++) {
  along(k & 1 ? counts(12) : parts(12), [], 12);
  total(parts(9), counts(9));
  inPlace(parts(7));
  woven(k & 1 ? counts(9) : parts(9), parts(9), counts(9), parts(9), new Array(9).fill(0.5));
}
const lists = {
  counts: () => counts(9),
  parts: () => parts(9),
  hole: () => but(parts(9), 4),
  first: () => but(parts(9), 0),
  last: () => but(counts(9), 8),
  holes: () => [1, , 3, , 5.5, , 7, , 9],
  undefined: () => but(parts(9), 3, null),
  text: () => but(parts(9), 5, "2.5"),
  word: () => but(counts(9), 2, "w"),
  nan: () => but(parts(9), 6, NaN),
  big: () => but(parts(9), 1, 3n),
  yes: () => but(counts(9), 7, true),
  object: () => but(parts(9), 4, { valueOf: () => 1.5 }),
  list: () => but(parts(9), 4, [8]),
  short: () => [1.5],
  none: () => [],
  far: () => but(parts(9), 300, 1),
  zero: () => [-0, 0, -0, 0, -0, 0],
  great: () => [1e308, -1e308, 2 ** 53, 1, 2, 3],
  view: () => new Float32Array(parts(9)),
  bytes: () => new Uint8Array(counts(9)),
  heir: () => Object.setPrototypeOf(but(parts(9), 4), { __proto__: Array.prototype, 4: 0.75 }),
  frozen: () => Object.freeze(parts(9)),
  symbol: () => but(parts(9), 2, Symbol.iterator),
};
for (const name of Object.keys(lists))
  console.log(
    name,
    told(() => along(lists[name](), [], 9)),
    told(() => total(lists[name](), parts(9))),
    told(() => total(counts(9), lists[name]())),
    told(() => inPlace(lists[name]())),
    told(() => woven(lists[name](), parts(9), counts(9), parts(9), new Array(6).fill(0.5))),
    told(() => woven(parts(9), counts(9), lists[name](), lists[name](), new Array(6).fill(0.5))),
  );
const same = parts(8);
console.log(
  told(() => along(same, same, 8)),
  told(() => along(parts(6), new Int16Array(6), 6)),
  told(() => along(parts(6), Object.freeze([]), 6)),
  told(() => along(parts(5), [], 9)),
  told(() => along(null, [], 3)),
  told(() => along(null, [], 2)),
  told(() => total(parts(3), null)),
);
let order = "";
const slow = parts(6);
Object.defineProperty(slow, 3, {
  get() {
    order += "g";
    if (order.length === 2) slow.length = 4;
    return 2;
  },
});
console.log(
  told(() => along(slow, [], 6)),
  order,
);
blended.call(null, 1, 2, 3, 4);
const table = { leaning };
function byTable(list) {
  let s = 0;
  for (let i = 0; i < list.length; i++) s += table.leaning(list[i], s) * 0.5 + table.leaning(i, list[i]);
  return s;
}
for (let k = 0; k < 50; k++) byTable(parts(9));
console.log(
  told(() => byTable(lists.holes())),
  told(() => {
    table.leaning = (a, b) => (a === undefined ? 100 : a);
    return byTable(lists.holes());
  }),
  told(() => {
    table.leaning = 0;
    return byTable([1]);
  }),
);
