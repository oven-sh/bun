// Loops inside a loop leave sums of rows with holes behind: what comes round is a number, and nobody asks it again.
// STATISTIC: UnsatisfiableProofChecks >= 1
"use strict";
let asked = 0;
const seen = [],
  fs = [],
  grow = [],
  h = { v: 0 },
  view = new Float64Array(8);
const hid = [
  l => {
    try {
      if (Array.isArray(l)) {
        l[3] = "hid";
        l.length > 6 && (l.length -= 2);
      }
    } catch {}
  },
][JSON.parse("0")];
const show = l =>
  Array.isArray(l) || ArrayBuffer.isView(l)
    ? "[" +
      Array.from({ length: Math.min(l.length, 40) }, (_, i) => {
        if (!Object.hasOwn(l, i)) return "_";
        const v = l[i];
        return Object.is(v, -0)
          ? "-0"
          : typeof v === "string"
            ? JSON.stringify(v)
            : typeof v === "bigint"
              ? v + "n"
              : v && typeof v === "object"
                ? "o"
                : String(v);
      }).join() +
      "]"
    : l && typeof l === "object"
      ? "{" + Object.keys(l).length + "}"
      : Object.is(l, -0)
        ? "-0"
        : String(l);
const ints = (n, f) => JSON.parse(JSON.stringify(Array.from({ length: n }, (_, i) => f(i))));
function f0(p, q, o) {
  let n = 0;
  for (let i = 0; i < p.length - 1; i++) {
    let j = i;
    const x = p[i];
    o[i & 3] = x;
    do {
      q[j] = p[i];
      j++;
      o[1] = s;
    } while (j < q.length && p[j] < p[i]);
    n += j;
    if (n > 900) return "long";
  }
  return n;
}
function f1(p, q, o) {
  let s = 0;
  let w = 0;
  for (let i = 0; i < p.length; i++) {
    const x = p[i];
    let j = w;
    s = (s * 31 + x) | 0;
    while (j > 0 && o[j - 1] > x) {
      o[j] = o[j - 1];
      j--;
      if (s++ === 30) p.length > 4 && (p.length = 4);
    }
    s = (s * 31 + x) | 0;
    o[j] = x;
    w++;
  }
  return [w, s].join();
}
function f2(p, q, o) {
  let s = 0;
  let n = 0;
  for (let i = 0; i < q.length; i++) {
    let x = i;
    while (p[x] !== x) {
      p[x] = p[p[x]];
      x = p[x];
      n++;
      if (s++ === 30) q[1] = "mid";
      if (n > 900) return "long";
    }
    if (i === 12) Array.isArray(o) && o.unshift(5);
    q[i] = x;
  }
  return [n, s].join();
}
function f3(p, q, o) {
  let s = 0;
  let n = 0;
  for (let i = 0; i < p.length; i++) {
    const x = p[i],
      y = q[i];
    let j = o.length - 1;
    if (i === 12) throw new Error("at" + i);
    while (j > 0 && x < q[j - 1]) {
      q[i] = y;
      j = (j - 1) >> 1;
      if (s++ === 30) throw new RangeError("inner");
      if (++n > 900) return "long";
    }
    s += q[i];
    {
      const t = p[i];
      p[i] = q[i];
      q[i] = t;
    }
    o[j] = x;
  }
  return [n, s].join();
}
const lists = [
  () => ints(40, i => (i * 13) % 40),
  () => Float64Array.from({ length: 24 }, (_, i) => ((i * 7) % 23) / 2),
  () =>
    ints(24, i => ({
      valueOf() {
        asked++;
        return (i * 7) % 11;
      },
    })).map((v, i) => ({
      valueOf() {
        asked++;
        return (i * 7) % 11;
      },
    })),
  () => ({ length: 12, 0: 5, 1: 3, 2: 9 }),
  () => ints(24, i => (i === 17 ? 2147483648 : (i * 7) % 11)),
  () => ints(24, i => (i === 17 ? "t" : (i * 7) % 11)),
  () => [],
  () => Object.seal(ints(24, i => (i * 7) % 11)),
  () => ints(24, i => (BigInt ? (i * 7) % 11 : 0)).map(BigInt),
];
function f4(p, q, o) {
  let s = 0,
    n = 0;
  for (let i = 0; i < p.length - 1; i++) {
    let j = i;
    const x = p[i];
    o[i & 3] = x;
    do {
      q[j] = p[i];
      j++;
      s += j & 3;
      o[1] = s;
    } while (j < q.length && p[j] < p[i]);
    n += j;
    if (n > 900) return "long";
  }
  return [n, s].join();
}
const gs = [f0, f1, f2, f3, f4];
globalThis.kept = gs;
for (let t = 0; t < 12; t++)
  lists.forEach((lp, a) =>
    lists.forEach((lq, b) => {
      const line = [];
      for (const g of gs) {
        asked = 0;
        seen.length = fs.length = grow.length = 0;
        globalThis.sum = 0;
        h.v = 0;
        const p = lp(),
          q = lq(),
          o = [[], new Array(64).fill(0), [0.5, 1.5], p, new Float64Array(64), q][(a + b) % 6];
        let r;
        try {
          r = g(p, q, o);
        } catch (e) {
          r = e.name + e.message.slice(0, 4);
        }
        line.push(
          [r, show(p), show(q), show(o), asked, globalThis.sum, seen.length, fs.map(x => x()).join(), grow.length].join(
            "~",
          ),
        );
      }
      if (t < 2) {
        const x = line.join("|");
        let k = 7;
        for (let j = 0; j < x.length; j++) k = (k * 31 + x.charCodeAt(j)) | 0;
        console.log(t, a, b, k, x.slice(0, 120));
      }
    }),
  );
