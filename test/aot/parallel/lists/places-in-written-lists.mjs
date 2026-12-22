// list.indexOf(x) in loops, the list written in the file: as written, changed while the loop runs, with the same value twice, numbers and texts of every form sought.
const colors = ["red", "green", "blue"],
  digits = [3, 1, 4, 1, 5, 9, 2, 6],
  signs = [0, -0, 1.5, -1, 2147483647, -2147483648, 4294967295, 1e300],
  mixed = ["1", 1, "", 0, true, null, undefined],
  twice = ["a", "b", "a", "c", "b"],
  flags = [true, false],
  one = ["only"],
  none = [],
  long = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"],
  wide = ["été", "中文", "e"],
  halves = [0.5, NaN, 0.25, -0.5],
  grows = ["x", "y"],
  shrinks = ["p", "q", "r"],
  swaps = [1, 2, 3],
  holds = [1, , 3],
  frozen = Object.freeze(["f", "g", "h"]);
let moved = ["m", "n", "o"];
const rope = (a, b) => a + b,
  flat = s => {
    let x = 0;
    for (let k = 0; k < s.length; k++) x += s.charCodeAt(k);
    return s;
  };
const asked = [
  "red",
  "blue",
  "pink",
  rope("gre", "en"),
  flat(rope("bl", "ue")),
  Buffer.from("red").toString("latin1"),
  "1",
  1,
  1.0,
  "",
  0,
  -0,
  NaN,
  undefined,
  null,
  true,
  false,
  3,
  4,
  9,
  "9",
  1.5,
  2147483647,
  -2147483648,
  4294967295,
  1e300,
  -1,
  0.5,
  0.25,
  "a",
  "b",
  "c",
  "h",
  "j",
  "only",
  "été",
  rope("中", "文"),
  "x",
  "y",
  "z",
  "p",
  "q",
  "r",
  "f",
  "g",
  "m",
  "n",
  2,
  10n,
  {},
  [],
  Symbol.iterator,
  () => 1,
];
function count(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = asked[i % asked.length];
    out.push(
      colors.indexOf(v),
      digits.indexOf(v),
      signs.indexOf(v),
      mixed.indexOf(v),
      twice.indexOf(v),
      flags.indexOf(v),
      one.indexOf(v),
      none.indexOf(v),
      long.indexOf(v),
      wide.indexOf(v),
      halves.indexOf(v),
      holds.indexOf(v),
      frozen.indexOf(v),
    );
  }
  return out.join();
}
function member(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const v = asked[i % asked.length];
    out.push(
      [
        colors.includes(v),
        digits.includes(v),
        signs.includes(v),
        mixed.includes(v),
        twice.includes(v),
        halves.includes(v),
        holds.includes(v),
        frozen.includes(v),
      ]
        .map(Number)
        .join(""),
    );
  }
  return out.join();
}
function changing(n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    if (i === 10) grows.push("z");
    if (i === 20) grows[0] = "w";
    if (i === 15) shrinks.length = 1;
    if (i === 25) shrinks.push("q");
    if (i % 10 === 5) swaps.reverse();
    if (i === 30) swaps[1] = 2.5;
    out.push(
      grows.indexOf(asked[38 + (i % 3)]),
      shrinks.indexOf(asked[41 + (i % 3)]),
      swaps.indexOf(1 + (i % 3)),
      moved.indexOf(asked[46 + (i % 2)]),
    );
    if (i === 18) moved = ["n", "m"];
  }
  return out.join();
}
function typed(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    s = (s * 3 + digits.indexOf(i % 11)) | 0;
    if (digits.indexOf(i % 7) > -1) s += 2;
    if (colors.indexOf(colors[i % 3]) !== i % 3) s += 1000;
  }
  return s;
}
function inside(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const list = [i & 3, 2, i & 1];
    s +=
      list.indexOf(i & 3) * 3 +
      list.indexOf(2) +
      [5, 6, 7].indexOf(i % 9) +
      ["k", "l"].indexOf(asked[i % asked.length]);
  }
  return s;
}
function from(n) {
  const out = [];
  for (let i = 0; i < n; i++)
    out.push(
      digits.indexOf(1, i % 5),
      colors.indexOf("blue", -(i % 4)),
      twice.lastIndexOf("a"),
      digits.indexOf(),
      colors.indexOf(undefined),
    );
  return out.join();
}
function alias(n) {
  const same = digits,
    out = [];
  for (let i = 0; i < n; i++) {
    if (i === 5) same[3] = 100;
    if (i === 9) same.unshift(7);
    out.push(digits.indexOf(100), same.indexOf(7), digits.indexOf(1));
  }
  return out.join();
}
class Kind {
  static names = ["one", "two"];
  kinds = ["k0", "k1"];
  where(v) {
    let s = 0;
    for (let i = 0; i < 4; i++) s += Kind.names.indexOf(v) * 10 + this.kinds.indexOf(v);
    return s;
  }
}
for (let round = 0; round < 3; round++) {
  console.log(count(asked.length * 2));
  console.log(member(asked.length));
  console.log(changing(40));
  console.log(typed(200), inside(120), from(8), ["one", "two", "k1", "k2"].map(v => new Kind().where(v)).join());
}
console.log(alias(14), count(asked.length), typed(50));
