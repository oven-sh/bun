// A list of 16 to 99 words that the program writes out shares its storage, and a table of its words, until it is written to.
const top = [
  "alpha",
  "beta",
  "gamma",
  "delta",
  "epsilon",
  "zeta",
  "eta",
  "theta",
  "iota",
  "kappa",
  "lambda",
  "mu",
  "nu",
  "xi",
  "omicron",
  "pi",
  "rho",
  "beta",
];
const nested = {
  words: [
    "ab",
    "ba",
    "aab",
    "aba",
    "baa",
    "a",
    "b",
    "c",
    "abcdefgh",
    "abcdefgi",
    "hgfedcba",
    "abcdefghijklmnop",
    "abcdefghijklmnoq",
    "é",
    "ÿ",
    "0",
    "-1",
    "x y",
  ],
  other: 1,
};
const wide = [
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
  "дом",
  "√",
];
const withEmpty = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
  "thirteen",
  "fourteen",
  "fifteen",
  "sixteen",
];
const made = () => [
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "indigo",
  "violet",
  "black",
  "white",
  "gray",
  "brown",
  "pink",
  "teal",
  "cyan",
  "lime",
  "navy",
];
const short = () => ["red", "orange", "yellow"];
const inside = () => ({
  keys: ["k0", "k1", "k2", "k3", "k4", "k5", "k6", "k7", "k8", "k9", "k10", "k11", "k12", "k13", "k14", "k15", "k16"],
});
const lists = { top, nested: nested.words, wide, withEmpty, made: made(), short: short(), inside: inside().keys };
globalThis.lists = lists;

const pieces = text => text.slice(1, -1);
const widened = text => (text + "√").slice(0, -1);
const joined = text => (process.argv.length > 99 ? "?" : "") + text.slice(0, 1) + text.slice(1);
const forms = [
  text => text,
  text => pieces("<" + text + ">"),
  widened,
  joined,
  text => text.split("").join(""),
  text => new String(text).toString(),
];
const search = (list, sought) =>
  [
    list.indexOf(sought),
    list.includes(sought) ? 1 : 0,
    list.lastIndexOf(sought),
    list.indexOf(sought, 2),
    list.indexOf(sought, -3),
    list.includes(sought, 5) ? 1 : 0,
  ].join();
globalThis.search = search;

const searchAll = () => {
  for (const name of Object.keys(globalThis.lists)) {
    const list = globalThis.lists[name];
    const words = [...list];
    let answers = "";
    for (const word of [
      ...words,
      "absent",
      "",
      "alph",
      "alphaa",
      "aba ",
      "x",
      "дом",
      "дo",
      "ÿ",
      "ab",
      "ba",
      "abcdefgj",
      "k1",
      "k160",
    ])
      for (const form of forms) answers += globalThis.search(globalThis.lists[name], form(word)) + ";";
    for (const value of [undefined, null, 0, 1.5, NaN, true, Symbol.iterator, {}, [], 5n, new String("alpha")])
      answers += globalThis.search(list, value) + ";";
    let hash = 0;
    for (let i = 0; i < answers.length; i++) hash = (hash * 31 + answers.charCodeAt(i)) | 0;
    console.log(name, list.length, list[0], list[list.length - 1], list[list.length], hash, answers.slice(0, 40));
  }
};
searchAll();

// Written to, each list has its own words.
top.push("sigma");
nested.words[3] = "changed";
wide.length = 4;
lists.made.sort();
lists.inside.splice(2, 1);
withEmpty.reverse();
const second = made();
second[0] = "crimson";
console.log(
  top.indexOf("sigma"),
  top.includes("rho"),
  nested.words.indexOf("aba"),
  nested.words.indexOf("changed"),
  wide.includes("дом"),
  wide.join(),
  lists.made.indexOf("black"),
  made().indexOf("black"),
  second.indexOf("red"),
  made().indexOf("red"),
  second.indexOf("crimson"),
  lists.inside.indexOf("k2"),
  inside().keys.indexOf("k2"),
);
searchAll();

const third = made();
const frozen = Object.freeze(made());
third.extra = 1;
delete third[2];
third.unshift("first");
console.log(
  third.indexOf("yellow"),
  third.includes("violet"),
  third.indexOf("first"),
  frozen.indexOf("navy"),
  third.length,
  third.concat(frozen).lastIndexOf("navy"),
  JSON.stringify(made().slice(13)),
  [...made()].includes("navy"),
  made()
    .map(word => word.length)
    .join(""),
  made().filter(word => frozen.includes(word)).length,
);
const gathered = made();
for (const word of ["navy", "lime", "gold"]) if (!gathered.includes(word)) gathered.push(word);
console.log(gathered.length, gathered.indexOf("gold"), made().length);
class Words extends Array {}
const own = Words.from(made());
console.log(
  own.includes("teal"),
  Array.prototype.indexOf.call(made(), "teal"),
  Reflect.apply(Array.prototype.includes, made(), ["tea"]),
  Array.prototype.includes.call({ length: 2, 0: "a", 1: "teal" }, "teal"),
);
let found = 0;
for (let round = 0; round < 3000; round++)
  found += made().indexOf(lists.short[round % 3]) + (globalThis.lists.nested.includes(pieces("<b" + "a>")) ? 1 : 0);
console.log(found);
if (typeof Bun !== "undefined") Bun.gc(true);
searchAll();
