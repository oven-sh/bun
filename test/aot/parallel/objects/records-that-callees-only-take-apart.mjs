// STATISTIC: CallsInlined >= 200
// Functions that loops inside loops reach make a record for each call whose callee only takes it apart. Callees that keep the record, change it or pass it on, accessors, defaults and errors stand beside them.
const show = v =>
  v === undefined ? "_" : Object.is(v, -0) ? "-0" : typeof v === "object" && v ? JSON.stringify(v) : String(v);
const area = ({ w, h }) => w * h;
const edge = ({ w, h, closed = true }) => (closed ? 2 * (w + h) : w + h);
const moved = ({ x, y }, { dx = 0, dy = 0 } = {}) => x + dx - (y + dy);
const named = ({ name, ...rest }) => name + Object.keys(rest).length;
const nested = ({ at: { x, y }, size: [w, h] }) => x * h - y * w;
function weighed({ value, weight }) {
  return value * weight;
}
function clipped({ from, to, limit = Math.max(from, 3) }) {
  return (to > limit ? limit : to) - from;
}
function chosen(kind, n) {
  switch (kind) {
    case 0:
      return area({ w: n, h: n + 1 });
    case 1:
      return edge({ w: n, h: 2, closed: n > 2 });
    case 2:
      return moved({ x: n, y: 1 }, { dx: n });
    case 3:
      return nested({ at: { x: n, y: 2 }, size: [n, 3] });
    default:
      return weighed({ weight: n, value: 0.5 });
  }
}
function grid(h, w, kinds) {
  let sum = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      sum +=
        area({ w: x, h: y }) +
        edge({ w: x, h: y }) +
        moved({ x, y }) +
        clipped({ from: x, to: y * 2 }) +
        weighed({ value: x, weight: y });
      for (let k = 0; k < kinds; k++) sum += chosen(k, x + y);
    }
  return sum;
}
const gap = ({ from, to }) => (to > from ? to - from : from - to);
const both = ({ a, b }, { c = 1 } = {}) => a * c - b;
const sloped = ({ rise, run }) => rise / (run || 1);
const inside = ({ at, low, high }) => (at >= low && at < high ? 1 : 0);
const mixedOf = ({ left, right, part }) => left * (1 - part) + right * part;
const packed = ({ r, g, b }) => ((r & 31) << 10) | ((g & 31) << 5) | (b & 31);
const last = ({ list }) => list[list.length - 1];
function nestOne(h, w) {
  let s = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      s +=
        gap({ from: x, to: y }) +
        both({ a: x, b: y }) +
        both({ a: y, b: x }, { c: 2 }) +
        sloped({ rise: y, run: x }) +
        inside({ at: x, low: 1, high: h }) +
        mixedOf({ left: x, right: y, part: 0.5 }) +
        packed({ r: x, g: y, b: x + y }) +
        last({ list: [x, y] });
    }
  return s;
}
function nestTwo(h, w) {
  let s = 0;
  for (let y = h; y > 0; y--)
    for (let x = w; x > 0; x--) {
      if (x & 1) s += area({ w: x, h: y }) - gap({ from: y, to: 2 }) + packed({ r: y, g: 1, b: x });
      else s -= edge({ w: x, h: y, closed: false }) + sloped({ rise: 1, run: y }) + weighed({ value: y, weight: x });
      s += clipped({ from: 0, to: x, limit: 4 }) + inside({ at: y, low: 0, high: 5 });
    }
  return s;
}
function nestThree(h, w) {
  let s = 0;
  for (let y = 0; y < h; y++) {
    let row = moved({ x: y, y: 0 }) + both({ a: y, b: 1 });
    for (let x = 0; x < w; x++)
      row +=
        nested({ at: { x, y }, size: [x, y] }) +
        mixedOf({ left: row, right: x, part: 0.25 }) +
        gap({ from: row, to: x }) +
        last({ list: [row] }) +
        moved({ x, y }, { dy: 1 });
    s += row / 8;
  }
  return s;
}
function nestFour(rows) {
  let s = "";
  for (const row of rows)
    for (const each of row)
      s +=
        inside({ at: each, low: 2, high: 6 }) +
        "" +
        packed({ r: each, g: each, b: 0 }) +
        gap({ from: each, to: 3 }) +
        area({ w: each, h: 2 }) +
        edge({ w: each, h: each }) +
        sloped({ rise: each, run: 2 }) +
        ",";
  return s;
}
function nestFive(h, w, k) {
  let s = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let z = 0; z < k; z++)
        s +=
          weighed({ value: x, weight: z }) +
          area({ w: y, h: z }) +
          both({ a: x, b: z }) -
          clipped({ from: z, to: x }) +
          mixedOf({ left: x, right: y, part: z }) +
          inside({ at: z, low: y, high: x });
  return s;
}
function nestSix(h, w, d) {
  let s = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = x * d,
        v = y + d;
      s +=
        area({ w: u, h: v }) +
        edge({ w: u, h: v }) +
        moved({ x: u, y: v }, { dx: d }) +
        gap({ from: u, to: v }) +
        sloped({ rise: u, run: v }) +
        mixedOf({ left: u, right: v, part: d }) +
        weighed({ value: u, weight: d }) +
        both({ a: u, b: v }, { c: d }) +
        inside({ at: u, low: d, high: v }) +
        last({ list: [u, v] }) +
        clipped({ from: u, to: v }) +
        nested({ at: { x: u, y: v }, size: [v, u] });
    }
  return s;
}
function nestSeven(h, w) {
  let s = 0;
  for (let y = 0; y < h; y++) {
    s += packed({ r: y, g: y, b: y });
    for (let x = 0; x < w; x++) {
      s +=
        x < y
          ? area({ w: x, h: 1 }) + gap({ from: x, to: 0 }) + both({ a: x, b: 2 })
          : edge({ w: y, h: 1 }) + sloped({ rise: x, run: 3 }) + mixedOf({ left: 1, right: x, part: 0.5 });
      s +=
        x & 1
          ? weighed({ value: x, weight: 2 }) + inside({ at: x, low: 1, high: 4 })
          : clipped({ from: 1, to: x }) + moved({ x, y: 2 }, { dx: 1, dy: 1 });
    }
    s -= last({ list: [s, y] }) / 2;
  }
  return s;
}
function nestEight(h, w) {
  let s = 0,
    y = h;
  while (y-- > 0) {
    let x = w;
    do {
      s +=
        gap({ from: area({ w: x, h: y }), to: edge({ w: x, h: y }) }) +
        both({ a: weighed({ value: x, weight: y }), b: moved({ x, y }) }) +
        mixedOf({
          left: gap({ from: x, to: 1 }),
          right: packed({ r: x, g: y, b: 1 }),
          part: inside({ at: x, low: 0, high: y }),
        }) +
        sloped({ rise: clipped({ from: x, to: y, limit: 2 }), run: last({ list: [1, x] }) });
    } while (--x > 0);
  }
  return s;
}
function nestNine(list, w) {
  let s = 0;
  for (const each of list)
    for (let x = 0; x < w; x++) {
      s +=
        area({ w: each, h: x }) +
        edge({ w: each, h: x, closed: true }) +
        moved({ x: each, y: x }) +
        gap({ from: each, to: x }) +
        both({ a: each, b: x }, { c: 3 }) +
        sloped({ rise: each, run: x });
      s +=
        inside({ at: each, low: 0, high: x }) +
        mixedOf({ left: each, right: x, part: 0.125 }) +
        weighed({ value: each, weight: x }) +
        clipped({ from: x, to: each }) +
        last({ list: [each] });
    }
  return s;
}
function nestTen(h, w) {
  let s = 0;
  for (let y = 1; y <= h; y++)
    for (let x = 1; x <= w; x++) {
      const r = { w: x / 2, h: y / 2 };
      s +=
        area(r) +
        edge(r) +
        gap({ from: r.w, to: r.h }) +
        sloped({ rise: r.h, run: r.w }) +
        mixedOf({ left: r.w, right: r.h, part: 0.75 }) +
        moved({ x: r.w, y: r.h }, { dy: 0.5 }) +
        weighed({ value: r.w, weight: 3 }) +
        both({ a: r.h, b: r.w }) +
        packed({ r: x, g: y, b: 7 }) +
        inside({ at: r.w, low: 0.5, high: 2 }) +
        nested({ at: { x: r.w, y }, size: [x, r.h] }) +
        clipped({ from: r.w, to: r.h, limit: 1 });
    }
  return s;
}
function nestEleven(rows, n) {
  let s = 0;
  for (const { a, b } of rows)
    for (let k = 0; k < n; k++) {
      const up = k + a,
        down = b - k;
      if (up > down)
        s +=
          area({ w: up, h: down }) +
          edge({ w: up, h: down, closed: k > 1 }) +
          gap({ from: up, to: down }) +
          sloped({ rise: up, run: down }) +
          moved({ x: up, y: down });
      else
        s -=
          both({ a: up, b: down }, { c: k }) +
          mixedOf({ left: up, right: down, part: 0.5 }) +
          weighed({ value: down, weight: up }) +
          packed({ r: up, g: down, b: k }) +
          clipped({ from: up, to: down });
      s +=
        inside({ at: k, low: up, high: down }) +
        last({ list: [up, down] }) +
        nested({ at: { x: a, y: b }, size: [k, 1] });
    }
  return s;
}
function nestTwelve(h, w, text) {
  let s = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const code = text.charCodeAt((x + y) % text.length);
      s +=
        inside({ at: code, low: 97, high: 110 }) +
        packed({ r: code, g: x, b: y }) +
        area({ w: code, h: 1 }) +
        edge({ w: x, h: code }) +
        moved({ x: code, y: x }, { dx: y }) +
        gap({ from: code, to: 100 }) +
        both({ a: code, b: y }) +
        sloped({ rise: code, run: 4 }) +
        mixedOf({ left: code, right: x, part: 0.5 }) +
        weighed({ value: code, weight: 2 }) +
        clipped({ from: x, to: code }) +
        nested({ at: { x: code, y }, size: [x, 2] }) +
        last({ list: [x, code] });
    }
  return s;
}
function nestThirteen(rows) {
  let s = 0;
  for (let y = 0; y < rows.length; y++) {
    const row = rows[y];
    for (let x = 0; x + 1 < row.length; x++) {
      s +=
        area({ w: row[x], h: row[x + 1] }) +
        edge({ w: row[x], h: row[x + 1], closed: x !== y }) +
        gap({ from: row[x], to: row[x + 1] }) +
        moved({ x: row[x], y: row[x + 1] }, { dx: x, dy: y }) +
        sloped({ rise: row[x], run: row[x + 1] }) +
        both({ a: row[x], b: row[x + 1] }) +
        weighed({ value: row[x], weight: x }) +
        mixedOf({ left: row[x], right: row[x + 1], part: 0.5 }) +
        inside({ at: row[x], low: x, high: row[x + 1] }) +
        clipped({ from: row[x], to: row[x + 1] });
    }
  }
  return s;
}
function nestFourteen(n) {
  let s = 0;
  for (let a = 0; a < n; a++)
    for (let b = a; b < n; b++)
      s +=
        area({ w: a, h: b }) -
        edge({ w: b, h: a }) +
        gap({ from: a, to: b }) * sloped({ rise: b, run: a }) +
        both({ a, b }) -
        weighed({ value: a, weight: b }) +
        packed({ r: a, g: b, b: a }) +
        clipped({ from: a, to: b });
  return s;
}
console.log(nestFourteen(0), nestFourteen(7));
console.log(nestThirteen([[1, 2, 3], [4, 5], [], [6]]), nestThirteen([[0.5, 2, -1]]), nestThirteen([]));
console.log(nestTwelve(3, 4, "nesting"), nestTwelve(0, 2, "a"), nestTwelve(2, 9, "zA"));
console.log(
  nestEleven(
    [
      { a: 1, b: 5 },
      { a: 3, b: 2 },
      { a: 0.5, b: -1 },
    ],
    4,
  ),
  nestEleven([], 1),
);
console.log(nestNine([1, 2, 3], 4), nestNine([], 2), nestNine([0.5, -1], 3), nestTen(3, 4), nestTen(0, 1));
for (const [h, w] of [
  [0, 1],
  [2, 2],
  [6, 5],
])
  console.log(nestSix(h, w, 0.5), nestSix(h, w, 2), nestSeven(h, w), nestEight(h, w));
for (const [h, w] of [
  [0, 0],
  [1, 2],
  [4, 5],
  [9, 7],
])
  console.log(
    nestOne(h, w),
    nestTwo(h, w),
    nestThree(h, w),
    nestFive(h, w, 3),
    nestFour(Array.from({ length: h }, (_, y) => Array.from({ length: w }, (_, x) => x - y))).length,
  );
let keptRecords = [];
const keeps = record => {
  if (keptRecords.length < 4) keptRecords.push(record);
  return record.n;
};
const changes = record => {
  record.n *= 2;
  record.added = true;
  return record.n;
};
const passes = (record, f) => f(record) + record.n;
function beside(h, w) {
  let sum = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const shared = { n: x - y };
      sum += keeps({ n: x }) + changes(shared) + shared.n + passes({ n: y }, changes) + passes(shared, weighed2);
    }
  return sum;
}
const weighed2 = ({ n, missing }) => (missing === undefined ? n : NaN);
let order = [];
const loud = (name, v) => ({
  get n() {
    order.push(name);
    return v;
  },
});
function accessors(h, w) {
  let sum = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      sum +=
        weighed2(loud("n", x)) +
        area({
          get w() {
            if (order.length < 12) order.push("w" + x);
            return x;
          },
          h: 1,
        });
  return sum;
}
for (const [h, w] of [
  [0, 3],
  [1, 1],
  [3, 4],
  [12, 9],
])
  for (const kinds of [0, 2, 5]) console.log(h, w, kinds, grid(h, w, kinds), beside(h, w), accessors(h, w));
console.log(keptRecords.map(show).join(), order.slice(0, 16).join());
for (const record of [
  { w: "3", h: 2 },
  { w: null, h: 1 },
  {},
  { w: 2n, h: 3n },
  Object.create({ w: 5, h: 5 }),
  [],
  "text",
]) {
  let out = [];
  for (const f of [area, edge]) {
    try {
      out.push(show(f(record)));
    } catch (error) {
      out.push(error.constructor.name);
    }
  }
  try {
    out.push(named(record));
  } catch (error) {
    out.push(error.constructor.name);
  }
  console.log(out.map(String).join(" "));
}
for (const bad of [null, undefined])
  for (const f of [area, moved, nested, clipped]) {
    try {
      console.log(f(bad));
    } catch (error) {
      console.log(error.constructor.name);
    }
  }
try {
  console.log(nested({ at: null, size: [1, 2] }));
} catch (error) {
  console.log(error.constructor.name);
}
try {
  console.log(nested({ at: {}, size: 5 }));
} catch (error) {
  console.log(error.constructor.name);
}
function failing(h, w) {
  let seen = 0;
  try {
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        seen++;
        clipped(x * y === 6 ? null : { from: x, to: y });
      }
  } catch (error) {
    return seen + error.constructor.name;
  }
  return seen;
}
console.log(failing(2, 2), failing(9, 9));
