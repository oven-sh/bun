"use strict";
class Place {
  constructor(at) {
    this.at = at;
  }
}
const o = Array.from({ length: 13 }, (_, i) => ({
    i,
    toString() {
      return "o" + this.i;
    },
  })),
  s = ["a", "b", "key", "x".repeat(3), "long key of a map", "", "b"];
function f0(m, p, c, to, keys) {
  let a = 0,
    t = "",
    x,
    q = [];
  while (c.at <= to) {
    const i = c.at;
    const v0 = m.get(c.at++);
    if (v0 == null) {
      a++;
      continue;
    }
    const n = i;
    {
      const v = a;
      if (p.has(i + 1) === a > 3) {
        t += String(x);
      }
    }
    {
      let v;
      try {
        v = m.get(i);
        if (!v) {
          q.push(v);
        }
      } finally {
        q.push(v, i);
      }
    }
    {
      let v;
      try {
        v = m.get(i * 2);
        if (typeof v === "undefined") {
          t += String(v);
        }
      } finally {
        if (p.has(i)) t += "p";
        else t += "n";
      }
    }
  }
  return [a, t.slice(-60), x, q.length, q.slice(-12).join()];
}
for (const to of [-1, 41]) {
  for (const c of [new Place(0), { at: 1 }, new Place(2.5)]) {
    const m = new Map(),
      p = new Set();
    const keys = Array.from({ length: 25 }, (_, k) => k);
    console.log(0, String(f0(m, p, c, to, keys)), m.size, p.size, c.at);
  }
}
function* f1(m, p, c, to, keys) {
  let a = 0,
    t = "",
    x,
    q = [];
  for (const i of keys) {
    const n = i;
    {
      const v = m.get((i * 37) % 101);
      x = (v ?? -1) === -1 ? v : x;
    }
    {
      const v = m.get(-i);
      if (v != null) {
      } else {
        a ^= i;
      }
    }
    {
      let v = m.get(s[i % s.length]);
      if (typeof v !== "undefined") {
        v = i;
        m.set(s[i % s.length], v);
      }
      a += v === undefined ? 7 : 1;
    }
  }
  return [a, t.slice(-60), x, q.length, q.slice(-12).join()];
}
for (const to of [-1, 64]) {
  for (const c of [new Place(0), { at: 1 }, new Place(2.5)]) {
    const m = new Map(),
      p = new Set();
    for (let k = 0; k < 700; k++) {
      m.set(k * 7, k % 4 ? k / 2 : null);
      p.add(k);
    }
    const keys = Array.from({ length: 25 }, (_, k) => k);
    let w = 0;
    const g = f1(m, p, c, to, keys);
    for (;;) {
      const step = g.next(w % 3);
      if (step.done || w++ > 60) {
        console.log(1, String(step.value), w);
        break;
      }
      if (w % 11 === 0) console.log(String(step.value));
      if (w % 17 === 5) m.set(w, w);
    }
  }
}
function f2(m, p, c, to, keys) {
  let a = 0,
    t = "",
    x,
    q = [];
  let i = 0;
  while (i <= to) {
    const n = i;
    i++;
    {
      const v = a;
      if (p.has(i) === a > 3) {
        m.delete(i);
      }
    }
    {
      let v;
      try {
        v = m.get(n);
        if (typeof v === "undefined") {
          m.delete(i + 1);
        }
      } finally {
      }
    }
  }
  return [a, t.slice(-60), x, q.length, q.slice(-12).join()];
}
for (const to of [0, 64]) {
  for (const c of [new Place(0), { at: 1 }, new Place(2.5)]) {
    const m = new Map(),
      p = new Set();
    for (let k = 0; k < 190; k++) {
      m.set(k * 7, k % 4 ? k / 2 : null);
      p.add(k);
    }
    const keys = Array.from({ length: 25 }, (_, k) => k);
    console.log(2, String(f2(m, p, c, to, keys)), m.size, p.size, c.at);
  }
}
function e9(c, m, to) {
  let a = 0,
    w = 0;
  while (c.at <= to && w++ < 70) {
    const v = m.get(c.at++);
    if (v == null) continue;
    a += v;
  }
  let z = 0;
  for (let i = 2147483600; i <= to && z < 60; i++) z++;
  return [c.at, a, w, z];
}
for (const to of [2147483647, 3])
  console.log(
    9,
    e9(
      new Place(2147483600),
      new Map([
        [2147483604, 4],
        [2147483647, 5],
        [2147483648, 6],
      ]),
      to,
    ).join(),
    e9({ at: 2147483600 }, new Map(Array.from({ length: 20 }, (_, k) => [2147483630 + k, k])), to).join(),
  );
