// A search moves two bounds towards each other and asks whether they have met at the end of its turn: that they lie within the list is found at the only way back, so the place between them is an index. Lists of every kind, starts that are no numbers, orders that throw, step over and never meet.
"use strict";
function stairBelow(stairs, height, low, high) {
  if (high > low)
    do {
      const third = low + Math.floor((high - low) / 3);
      if (stairs[third] > height) high = third;
      else low = third + 1;
    } while (low < high);
  return low;
}
function stairBy(stairs, height, rank, low = 0, high = stairs.length) {
  if (low >= high) return low;
  do {
    const at = (low + high) >> 1;
    const r = rank(stairs[at], height);
    if (r === 0) return at;
    if (r < 0) low = at + 1;
    else high = at;
  } while (low !== high);
  return ~low;
}
function bothEnds(list, sum) {
  let a = 0,
    b = list.length - 1,
    turns = 0;
  if (b < 1) return "short";
  do {
    turns++;
    const v = list[a] + list[b];
    if (v === sum) return a + "+" + b;
    if (v < sum) a++;
    else b--;
  } while (a < b);
  return "none after " + turns;
}
function peak(list) {
  let low = 0,
    high = list.length - 1;
  if (high < 0) return -1;
  do {
    const at = low + ((high - low) >>> 1);
    if (list[at] < list[at + 1]) low = at + 1;
    else high = at;
  } while (low < high);
  return low;
}
function narrowed(f, low, high, least) {
  let turns = 0;
  do {
    const at = (low * 3 + high) / 4;
    if (f(at) < 0) low = at;
    else high = at;
    turns++;
  } while (high - low > least && turns < 200);
  return [low, turns];
}
const told = run => {
    try {
      const v = run();
      return Array.isArray(v) ? v.map(x => Math.round(x * 1e6) / 1e6).join("~") : String(v);
    } catch (error) {
      return error.constructor.name;
    }
  },
  rank = (a, b) => a - b,
  words = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const lists = {
  counts: [1, 3, 3, 7, 12, 20, 21, 40],
  parts: [0.5, 1.25, 3, 3.75, 9.5, 12.125],
  one: [4],
  none: [],
  holes: [1, , 5, , 9],
  texts: ["a", "c", "e", "g"],
  mixed: [1, "2", 3.5, null, 5],
  back: [9, 7, 5, 3, 1],
  same: [2, 2, 2, 2, 2],
  nan: [1, NaN, 3, NaN, 5],
  bytes: new Uint8Array([1, 2, 4, 8, 16]),
  reals: new Float32Array([0.1, 0.2, 0.4]),
  wide: [-(2 ** 40), -1, 0, 2 ** 31, 2 ** 53],
  zero: [-0, 0, -0],
  big: [1n, 2n, 5n],
  text: "acegi",
  record: { length: 3, 0: 1, 1: 2, 2: 3 },
};
for (let k = 0; k < 150; k++) {
  const list = k & 1 ? lists.counts : lists.parts;
  stairBelow(list, k % 14, 0, list.length);
  stairBy(list, k % 9, rank);
  bothEnds(list, k % 30);
  peak(list);
  narrowed(x => x * x - k, 0, 20, 1e-3);
}
for (const name of Object.keys(lists)) {
  const list = lists[name];
  console.log(
    name,
    [0, 3, 3.75, 9, 100, "d", 2n, NaN]
      .map(
        h =>
          told(() => stairBelow(list, h, 0, list.length)) +
          "," +
          told(() => stairBy(list, h, name === "texts" || name === "text" ? words : rank)) +
          "," +
          told(() => bothEnds(list, h)),
      )
      .join(" "),
    told(() => peak(list)),
  );
}
const c = lists.counts;
console.log(
  [
    [0, 8],
    [2, 5],
    [5, 2],
    [3, 3],
    [-2, 4],
    [0, 50],
    [1.5, 6.5],
    [NaN, 4],
    [null, 8],
    [undefined, 8],
    [0, undefined],
    [0, 9],
    [true, 7],
  ]
    .map(([a, b]) => told(() => stairBelow(c, 12, a, b)) + "/" + told(() => stairBy(c, 12, rank, a, b)))
    .join(" "),
);
let asks = 0;
console.log(
  told(() =>
    stairBy(c, 5, () => {
      asks++;
      if (asks > 3) throw new RangeError("enough");
      return -1;
    }),
  ),
  asks,
  told(() => stairBy(c, 5, () => undefined, 0, 2)),
  told(() => stairBy(c, 5, () => "0")),
  told(() => stairBy(c, 5, (a, b) => ({ valueOf: () => a - b }))),
  told(() => stairBy(c, 5, null)),
  told(() => stairBy(null, 5, rank)),
  told(() => stairBy(c, 5, () => 1n)),
);
const shrink = [1, 2, 3, 4, 5, 6, 7, 8];
console.log(
  told(() =>
    stairBy(shrink, 9, (a, b) => {
      shrink.length = 5;
      return a === undefined ? 1 : a - b;
    }),
  ),
  shrink.length,
);
const grow = [1, 2];
console.log(
  told(() =>
    stairBy(grow, 9, (a, b) => {
      if (grow.length < 6) grow.push(grow.length + 1);
      return a - b;
    }),
  ),
);
const loud = [];
console.log(
  told(() =>
    peak(
      new Proxy([1, 5, 3], {
        get(o, k) {
          loud.push(String(k));
          return o[k];
        },
      }),
    ),
  ),
  loud.join(),
);
console.log(
  told(() => narrowed(x => x * x * x - 10, 0, 8, 1e-6)),
  told(() => narrowed(x => x - 1, "0", 4, 0.1)),
  told(() => narrowed(() => NaN, -1, 1, 0.5)),
  told(() => narrowed(x => x, 5, -5, 1)),
  told(() => narrowed(x => 1n - BigInt(x | 0), 0, 4, 1)),
  told(() => narrowed(Math.sin, 2, 4, 1e-9)),
);
