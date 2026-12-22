// STATISTIC: ArrayCallbacksRunByStubs >= 3
// map() and reduce() with callbacks that read a field of the object in a field of an element.
const one = Number("1");
let seen = 0;
function cities(list, c) {
  if (c === "never") {
    console.log("never 0", c * 2, c - 0, "x" + c, c % 3);
    console.log("never 1", c * 3, c - 1, "x" + c, c % 4);
    console.log("never 2", c * 4, c - 2, "x" + c, c % 5);
    console.log("never 3", c * 5, c - 3, "x" + c, c % 6);
    console.log("never 4", c * 6, c - 4, "x" + c, c % 7);
    console.log("never 5", c * 7, c - 5, "x" + c, c % 8);
    console.log("never 6", c * 8, c - 6, "x" + c, c % 9);
    console.log("never 7", c * 9, c - 7, "x" + c, c % 10);
    console.log("never 8", c * 10, c - 8, "x" + c, c % 11);
    console.log("never 9", c * 11, c - 9, "x" + c, c % 12);
    console.log("never 10", c * 12, c - 10, "x" + c, c % 13);
    console.log("never 11", c * 13, c - 11, "x" + c, c % 14);
    console.log("never 12", c * 14, c - 12, "x" + c, c % 15);
    console.log("never 13", c * 15, c - 13, "x" + c, c % 16);
    console.log("never 14", c * 16, c - 14, "x" + c, c % 17);
    console.log("never 15", c * 17, c - 15, "x" + c, c % 18);
    console.log("never 16", c * 18, c - 16, "x" + c, c % 19);
    console.log("never 17", c * 19, c - 17, "x" + c, c % 20);
    console.log("never 18", c * 20, c - 18, "x" + c, c % 21);
    console.log("never 19", c * 21, c - 19, "x" + c, c % 22);
    console.log("never 20", c * 22, c - 20, "x" + c, c % 23);
    console.log("never 21", c * 23, c - 21, "x" + c, c % 24);
    console.log("never 22", c * 24, c - 22, "x" + c, c % 25);
    console.log("never 23", c * 25, c - 23, "x" + c, c % 26);
  }
  return list.map(x => x.address.city);
}
function numbers(list, c) {
  if (c === "never") {
    console.log("never 0", c * 2, c - 0, "x" + c, c % 3);
    console.log("never 1", c * 3, c - 1, "x" + c, c % 4);
    console.log("never 2", c * 4, c - 2, "x" + c, c % 5);
    console.log("never 3", c * 5, c - 3, "x" + c, c % 6);
    console.log("never 4", c * 6, c - 4, "x" + c, c % 7);
    console.log("never 5", c * 7, c - 5, "x" + c, c % 8);
    console.log("never 6", c * 8, c - 6, "x" + c, c % 9);
    console.log("never 7", c * 9, c - 7, "x" + c, c % 10);
    console.log("never 8", c * 10, c - 8, "x" + c, c % 11);
    console.log("never 9", c * 11, c - 9, "x" + c, c % 12);
    console.log("never 10", c * 12, c - 10, "x" + c, c % 13);
    console.log("never 11", c * 13, c - 11, "x" + c, c % 14);
    console.log("never 12", c * 14, c - 12, "x" + c, c % 15);
    console.log("never 13", c * 15, c - 13, "x" + c, c % 16);
    console.log("never 14", c * 16, c - 14, "x" + c, c % 17);
    console.log("never 15", c * 17, c - 15, "x" + c, c % 18);
    console.log("never 16", c * 18, c - 16, "x" + c, c % 19);
    console.log("never 17", c * 19, c - 17, "x" + c, c % 20);
    console.log("never 18", c * 20, c - 18, "x" + c, c % 21);
    console.log("never 19", c * 21, c - 19, "x" + c, c % 22);
    console.log("never 20", c * 22, c - 20, "x" + c, c % 23);
    console.log("never 21", c * 23, c - 21, "x" + c, c % 24);
    console.log("never 22", c * 24, c - 22, "x" + c, c % 25);
    console.log("never 23", c * 25, c - 23, "x" + c, c % 26);
  }
  const made = list.map(x => x.address.number);
  return made;
}
function total(list, c) {
  if (c === "never") {
    console.log("never 0", c * 2, c - 0, "x" + c, c % 3);
    console.log("never 1", c * 3, c - 1, "x" + c, c % 4);
    console.log("never 2", c * 4, c - 2, "x" + c, c % 5);
    console.log("never 3", c * 5, c - 3, "x" + c, c % 6);
    console.log("never 4", c * 6, c - 4, "x" + c, c % 7);
    console.log("never 5", c * 7, c - 5, "x" + c, c % 8);
    console.log("never 6", c * 8, c - 6, "x" + c, c % 9);
    console.log("never 7", c * 9, c - 7, "x" + c, c % 10);
    console.log("never 8", c * 10, c - 8, "x" + c, c % 11);
    console.log("never 9", c * 11, c - 9, "x" + c, c % 12);
    console.log("never 10", c * 12, c - 10, "x" + c, c % 13);
    console.log("never 11", c * 13, c - 11, "x" + c, c % 14);
    console.log("never 12", c * 14, c - 12, "x" + c, c % 15);
    console.log("never 13", c * 15, c - 13, "x" + c, c % 16);
    console.log("never 14", c * 16, c - 14, "x" + c, c % 17);
    console.log("never 15", c * 17, c - 15, "x" + c, c % 18);
    console.log("never 16", c * 18, c - 16, "x" + c, c % 19);
    console.log("never 17", c * 19, c - 17, "x" + c, c % 20);
    console.log("never 18", c * 20, c - 18, "x" + c, c % 21);
    console.log("never 19", c * 21, c - 19, "x" + c, c % 22);
    console.log("never 20", c * 22, c - 20, "x" + c, c % 23);
    console.log("never 21", c * 23, c - 21, "x" + c, c % 24);
    console.log("never 22", c * 24, c - 22, "x" + c, c % 25);
    console.log("never 23", c * 25, c - 23, "x" + c, c % 26);
  }
  return list.reduce((s, x) => s + x.address.number, c);
}
const text = list =>
  Array.isArray(list)
    ? list.length +
      ":" +
      Array.from(list, v => (Object.is(v, -0) ? "-0" : typeof v === "string" ? JSON.stringify(v) : String(v))).join()
    : Object.is(list, -0)
      ? "-0"
      : typeof list === "string"
        ? JSON.stringify(list)
        : String(list);
const made = (n, shape) => JSON.parse(JSON.stringify(Array.from({ length: n }, (_, i) => shape(i))));
const plain = i => ({ id: i, address: { city: "c" + i, number: i * 3 } });
const wide = i => ({
  a: 1,
  b: 2,
  c: 3,
  d: 4,
  e: 5,
  f: 6,
  g: 7,
  h: 8,
  address: { a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, city: "w" + i, number: i + 0.5 },
});
const lists = [
  ["plain", made(6, plain)],
  ["wide", made(4, wide)],
  ["one", made(1, plain)],
  ["empty", []],
  ["two shapes", [...made(3, plain), ...made(2, wide), ...made(1, plain)]],
  ["inner shapes", [...made(2, plain), { id: 9, address: { number: 4, city: "x", more: 1 } }, ...made(1, plain)]],
  [
    "own records",
    [
      { id: 1, address: { city: "a", number: 1 } },
      { id: 2, address: { city: "b", number: 0.5 } },
    ],
  ],
  ["no address", [...made(2, plain), { id: 3 }]],
  ["null", [...made(1, plain), { id: 3, address: null }]],
  ["number", [...made(1, plain), { id: 3, address: 5 }]],
  ["string", [...made(1, plain), { id: 3, address: "text" }]],
  [
    "a getter",
    [
      ...made(1, plain),
      {
        id: 3,
        get address() {
          seen++;
          return { city: "g", number: 2 };
        },
      },
    ],
  ],
  [
    "an inner getter",
    [
      ...made(1, plain),
      {
        id: 3,
        address: {
          city: "g",
          get number() {
            seen++;
            return 7;
          },
        },
      },
    ],
  ],
  ["inherited", [...made(1, plain), Object.create({ address: { city: "p", number: 8 } })]],
  ["no number", [...made(1, plain), { id: 1, address: { city: "z", number: "9" } }]],
  ["a hole", [made(1, plain)[0], , made(1, plain)[0]]],
  [
    "large",
    [
      { id: 1, address: { city: "l", number: 2147483647 } },
      { id: 1, address: { city: "l", number: 2147483647 } },
      { id: 1, address: { city: "l", number: -0 } },
    ],
  ],
  [
    "a proxy",
    [
      ...made(1, plain),
      new Proxy(
        { id: 1, address: { city: "q", number: 6 } },
        {
          get(o, key) {
            seen++;
            return o[key];
          },
        },
      ),
    ],
  ],
];
function ask() {
  for (const [name, list] of lists) {
    let a,
      b,
      c = "";
    try {
      a = text(cities(list, 1));
    } catch (e) {
      a = e.constructor.name;
    }
    try {
      b = text(numbers(list, 1));
    } catch (e) {
      b = e.constructor.name;
    }
    for (const start of [0, 0.5, -0, "s", one]) {
      try {
        c += text(total(list, start)) + ";";
      } catch (e) {
        c += e.constructor.name + ";";
      }
    }
    console.log(name, a, b, c, seen);
  }
}
for (let k = 0; k < 4; k++) ask();
