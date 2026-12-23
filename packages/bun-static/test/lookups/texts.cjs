const { below, pick, note, report, copyOf } = require("./common.cjs");
const { exercise } = require("./objects.cjs");

const word = length => Array.from({ length }, () => String.fromCharCode(97 + below(26))).join("");
const long = word(40);
const names = [word(3), word(8), word(16), word(17), long + "a", long + "b", word(4) + "π"];
const others = ["name", "value", "constructor", "toString", "x", "012", "-1", ""];
function store(o, key, value) {
  "use strict";
  o[key] = value;
}
for (let round = 0; round < 20; round++) {
  const keys = [pick(names), pick(names), pick(others), pick(names)];
  const copies = keys.map(copyOf);
  const spell = n => (below(2) ? copies[n] : copyOf(keys[n]));
  const uses = [
    o => keys.forEach((_, n) => (o[spell(n)] = below(100))),
    o => keys.forEach((_, n) => store(o, spell(n), [n])),
    o => keys.forEach((_, n) => note(typeof o[spell(n)], Object.hasOwn(o, spell(n)), spell(n) in Object(o))),
    o => note(typeof o[copyOf(pick(names))], typeof o[copyOf(pick(others))]),
    o => {
      const copy = {};
      for (const key in o) copy[key] = o[key];
      note(JSON.stringify(copy));
    },
    o => keys.forEach((key, n) => note(o[spell(n)] === o[key], JSON.stringify(o[spell(n)]))),
  ];
  // Once Object.prototype has had such a key, no memo adds one.
  exercise(keys, o => pick(uses)(o), round > 15 && !process.env.SEALED);
  report();
}
