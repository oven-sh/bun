// Nanoseconds for each object, by the way that a Value is used. Compare as for particles.ts.
import type { Exact, Value } from "bun";
type V = Value<{ x: number; y: number }>;
type E = Exact<{ at: V; r: Value<[number, number]>; loc?: Value<{ start: V; end: V }> }>;
type Plain = { pos: V; w: number };
const all: E[] = [],
  plain: Plain[] = [],
  v: V = { x: 1.5, y: 2.5 };
for (let i = 0; i < 1000; i++) {
  all.push({
    at: { x: i + 0.5, y: 0.25 },
    r: [i + 0.5, 0.25],
    loc: { start: { x: i + 0.5, y: 0.5 }, end: { x: 1.5, y: 0.5 } },
  });
  plain.push({ pos: { x: i + 0.5, y: 1 }, w: 0.5 });
}
const fs = {
  flat() {
    let s = 0;
    for (const e of all) {
      const { x, y } = e.at;
      s += x * y;
    }
    return s;
  },
  nested() {
    let s = 0;
    for (const e of all) {
      const {
        start: { x },
      } = e.loc!;
      s += x;
    }
    return s;
  },
  holder() {
    let s = 0;
    for (const {
      at: { x },
    } of all)
      s += x;
    return s;
  },
  tuple() {
    let s = 0;
    for (const e of all) {
      const [a, b] = e.r;
      s += a * b;
    }
    return s;
  },
  compare() {
    let s = 0;
    for (const e of all) if (e.at.x > 500) s++;
    return s;
  },
  typeOf() {
    let s = 0;
    for (const e of all) if (typeof e.loc !== "undefined") s++;
    return s;
  },
  update() {
    for (const e of all) e.at = { ...e.at, x: e.at.x + 1 };
    return 0;
  },
  fromVar() {
    for (const e of all) e.at = { ...v };
    return 0;
  },
  notExact() {
    let s = 0;
    for (const b of plain) {
      s += b.pos.x;
      s += b.w * 2;
    }
    return s;
  },
};
let out = "",
  sum = 0;
for (const [n, f] of Object.entries(fs)) {
  const t = process.cpuUsage();
  for (let i = 0; i < 1e4; i++) sum += f();
  const u = process.cpuUsage(t);
  out += `${n} ${((u.user + u.system) / 1e4).toFixed(1)} `;
}
console.log(out, sum);
