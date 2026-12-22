// Texts of every making are sought in lists of texts of every making: atoms, fresh, pieces, joins, wide, of JSON, of constants, with holes, numbers and objects beside.
"use strict";
const out = [],
  say = (...v) => out.push(v.join());
const LIST = ["2", "3", "4", "5", "6", "7", "8", "9", "T", "J", "Q", "K", "A"],
  words = ["alpha", "beta", "gamma", "delta", "", "\u00e9t\u00e9", "\u4e2d\u6587", "a", "b", "alpha"];
const copies = w => [
  w,
  (w + "!").slice(0, -1),
  w.length ? w[0] + w.slice(1) : "",
  [...w].join(""),
  JSON.parse(JSON.stringify(w)),
  String(w),
  `${w}`,
  Object.keys({ [w || "empty"]: 1 })[0],
  w.split("").reverse().reverse().join(""),
  ("xx" + w + "yy").substring(2, 2 + w.length),
  w.normalize(),
  w.toLowerCase().toUpperCase().toLowerCase(),
  new String(w).toString(),
  w.repeat(1),
  w.concat(""),
];
const lists = () => [
  LIST,
  words,
  words.map(w => (w + "!").slice(0, -1)),
  words.map(w => w.slice(0, 1) + w.slice(1)),
  [...words, , "last"],
  [1, "1", 1.5, null, undefined, true, "alpha", {}, "beta", NaN, 10n, "a"],
  JSON.parse(JSON.stringify(words)),
  Object.freeze([...words]),
  words.slice().reverse(),
  new Array(5),
  [],
  ["alpha" + "", "al" + "pha"],
  words.map(w => Object.keys({ [w || "e"]: 0 })[0]),
  Array.from("the quick brown fox"),
  (() => {
    const l = [...words];
    delete l[1];
    l.length = 20;
    return l;
  })(),
  class extends Array {}.from(words),
];
for (let r = 0; r < 12; r++) {
  if (r === 11) out.length = 0;
  for (const l of lists())
    for (const w of ["alpha", "a", "", "beta", "\u00e9t\u00e9", "\u4e2d\u6587", "T", "A", "none", "q"])
      for (const c of copies(w)) {
        const i = [
          l.indexOf(c),
          l.includes(c),
          l.lastIndexOf(c),
          l.indexOf(c, 1),
          l.indexOf(c, -3),
          l.includes(c, 2),
          l.indexOf(c, 100),
        ];
        if (r === 11) say(...i.map(Number));
      }
}
const obj = {};
for (let i = 0; i < 300; i++) {
  const k = "k" + (i % 37);
  obj[k] = i;
  LIST.indexOf(k);
}
say(
  Object.keys(obj).indexOf("k36"),
  Object.keys(obj).indexOf("k" + 36),
  Object.keys(obj)
    .map(k => k.slice(0))
    .indexOf("k5"),
);
let h = 7;
const text = out.join("|");
for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
console.log(out.length, text.length, h, text.slice(0, 600));
