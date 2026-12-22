// STATISTIC: ArrayCallbacksRunByStubs >= 7
// Callbacks that test the type of an element or of one of its fields, and that compare with a field of a captured object.
let seen = 0;
function defined(list, c) {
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
  return list.filter(x => x !== undefined);
}
function present(list, c) {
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
  return list.filter(x => x != null);
}
function strings(list, c) {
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
  return list.every(x => typeof x === "string");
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
  return list.findIndex(x => typeof x === "number");
}
function flags(list, c) {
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
  return list.some(x => typeof x === "boolean");
}
function names(list, c) {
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
  return list.filter(x => typeof x.name === "string");
}
function nameless(list, c) {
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
  return list.find(x => x.name === undefined);
}
function bigs(list, c) {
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
  return list.some(x => typeof x.name === "bigint");
}
function same(list, other, c) {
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
  return list.find(x => x.name === other.name);
}
function older(list, other, c) {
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
  return list.filter(x => x.age > other.age);
}
const show = v =>
  Array.isArray(v)
    ? v.length + "[" + Array.from(v, show).join() + "]"
    : v && typeof v === "object"
      ? "{" + Object.keys(v) + "}"
      : typeof v === "symbol"
        ? "symbol"
        : typeof v === "bigint"
          ? v + "n"
          : typeof v === "string"
            ? JSON.stringify(v)
            : String(v);
const values = [
  ["a", "b"],
  ["a", 1],
  [1, 2, 3],
  [0.5, 1.5],
  [undefined, 1],
  [null, "x", undefined],
  [true, "x"],
  [],
  [Symbol("s"), 2n],
  ["r" + Number("1"), "r"],
  [() => 1, {}],
  [1, , 2],
  [NaN, "n"],
  Object.freeze(["f", null]),
];
const records = [
  [
    { name: "a", age: 1 },
    { name: "b", age: 2 },
  ],
  JSON.parse('[{"name":"a","age":3},{"age":5},{"name":null,"age":1}]'),
  [{ name: 7, age: "4" }],
  [
    {
      get name() {
        seen++;
        return "g";
      },
      age: 1,
    },
  ],
  [{ name: 3n, age: 2 }],
  [
    { name: Symbol("s"), age: 2 },
    { name: undefined, age: 0.5 },
  ],
  [],
  [null],
  ["text", { name: "t", age: 9 }],
  [new Proxy({ name: "p", age: 1 }, {})],
  [{ a: 1, b: 2, c: 3, d: 4, e: 5, f: 6, g: 7, name: "w", age: -0 }],
];
const others = [
  { name: "a", age: 1 },
  { name: "r" + Number("1"), age: 0.5 },
  { age: 2n },
  {
    get name() {
      seen++;
      return "g";
    },
    get age() {
      seen++;
      return 1;
    },
  },
  undefined,
  null,
  "text",
  JSON.parse('{"name":"b","age":2}'),
  Object.create({ name: "a", age: 1 }),
  new Proxy({ name: "a", age: 1 }, {}),
  { name: NaN, age: NaN },
  () => 1,
];
for (let k = 0; k < 3; k++) {
  for (const list of values) {
    let said = [];
    for (let i = 0; i < 2; i++)
      said = [defined(list, 1), present(list, 1), strings(list, 1), numbers(list, 1), flags(list, 1)];
    console.log(show(said));
  }
  for (const list of records) {
    for (let i = 0; i < 2; i++) {
      try {
        console.log("names", show(names(list, 1)));
      } catch (e) {
        console.log(e.constructor.name, seen);
      }
    }
    for (let i = 0; i < 2; i++) {
      try {
        console.log("nameless", show(nameless(list, 1)), bigs(list, 1));
      } catch (e) {
        console.log(e.constructor.name, seen);
      }
    }
    for (const other of others) {
      try {
        console.log("same", show(same(list, other, 1)), seen);
      } catch (e) {
        console.log(e.constructor.name, seen);
      }
      try {
        console.log("older", show(older(list, other, 1)), seen);
      } catch (e) {
        console.log(e.constructor.name, seen);
      }
    }
  }
}
