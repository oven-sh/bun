// Elements under names, and off lists, that are used as bytes: what is expected in a Uint8Array does not come.
"use strict";
const hide = globalThis.Function("return x => x")();
const bits = hide((holder, key) => holder[key] & 128);
const shifted = hide((holder, key) => holder[key] << 8);
const isHigh = hide((holder, key) => holder[key] >= 128);
let gets = 0;
class Flags {
  constructor() {
    this.own = 200;
  }
  get computed() {
    gets++;
    return 130;
  }
}
Flags.prototype.inherited = 255;
const name = Symbol("name");
const flags = Object.assign(new Flags(), { late: 129, text: "131", [name]: 140, 7: 250 });
const dictionary = {};
for (let i = 0; i < 100; i++) dictionary["n" + i] = i * 9;
delete dictionary.n3;
const list = [
  1,
  200,
  2.5,
  "128",
  ,
  undefined,
  {
    valueOf() {
      return 190;
    },
  },
];
const holders = [
  flags,
  dictionary,
  list,
  Object.freeze([128, 127]),
  new Uint8Array([128, 1]),
  "text",
  new Proxy({ own: 255 }, {}),
  Object.create({ own: 160 }),
];
const keys = [
  "own",
  "inherited",
  "computed",
  "late",
  "text",
  "missing",
  name,
  "n5",
  "n20",
  "n" + holders.length,
  "0",
  "1",
  "length",
  0,
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  -1,
  1.5,
];
const out = [];
for (let t = 0; t < 60; t++) {
  for (const holder of holders) {
    const line = [];
    for (const key of keys) {
      for (const read of [bits, shifted, isHigh]) line.push(read(holder, key));
    }
    if (t === 30 || t === 59) out.push(line.join());
  }
  if (t === 40) {
    flags.own = 1;
    dictionary.n5 = 254;
    Flags.prototype.inherited = 3;
    Object.defineProperty(flags, "late", {
      get() {
        gets++;
        return 200;
      },
      configurable: true,
    });
    list.length = 1;
  }
}
console.log(out.join("\n"), gets);
