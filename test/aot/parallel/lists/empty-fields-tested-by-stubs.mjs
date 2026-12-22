// STATISTIC: ArrayCallbacksRunByStubs >= 13
// Callbacks that stubs run over objects whose fields are empty: an object of the class may lack any of them, and then inherit it.
let seen = 0;
class Part {
  constructor(i, lacks) {
    if (lacks !== "ok") this.ok = i % 3 === 0;
    if (lacks !== "name") this.name = (i & 1 ? "b" : "a") + i;
    if (lacks !== "age") this.age = i;
    if (lacks !== "size") this.size = i % 4;
    if (lacks !== "at") this.at = this;
  }
}
const hide = list => JSON.parse("0", () => list);
const make = (lacks, at) => hide(Array.from({ length: 12 }, (_, i) => new Part(i, i === at ? lacks : "")));
const show = v =>
  Array.isArray(v)
    ? v.length + "[" + Array.from(v, show).join() + "]"
    : v && typeof v === "object"
      ? "{" + Object.keys(v) + "}"
      : typeof v === "string"
        ? JSON.stringify(v)
        : Object.is(v, -0)
          ? "-0"
          : String(v);
function ok(list, c) {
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
  return list.find(x => x.ok);
}
function notOk(list, c) {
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
  return list.findIndex(x => !x.ok);
}
function named(list, c) {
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
  return list.some(x => x.name.startsWith("b"));
}
function typed(list, c) {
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
  return list.every(x => typeof x.name === "string");
}
function same(list, c) {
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
  return list.find(x => x.name === "b1");
}
function seven(list, c) {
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
  return list.findIndex(x => x.age === 7);
}
function missing(list, c) {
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
function older(list, c) {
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
  return list.some(x => x.age > 3);
}
function younger(list, c) {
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
  return list.every(x => x.age <= 9);
}
function kept(list, c) {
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
  return list.filter(x => x.ok);
}
function rest(list, c) {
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
  return list.filter(x => !x.name);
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
  return list.reduce((s, x) => s + x.age, 0);
}
function most(list, c) {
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
  return list.reduce((s, x) => Math.max(s, x.age), 0);
}
function sums(list, c) {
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
  return list.map(x => x.age + x.size);
}
function products(list, c) {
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
  return list.reduce((s, x) => s + x.age * x.size, 0.5);
}
function less(list, c) {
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
  return list.some(x => x.age < x.size);
}
function equal(list, c) {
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
  return list.find(x => x.age === x.size);
}
function ages(list, c) {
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
  return list.map(x => x.age);
}
function more(list, c) {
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
  return list.map(x => x.age + 1);
}
function deep(list, c) {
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
  return list.map(x => x.at.size);
}
function depth(list, c) {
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
  return list.reduce((s, x) => s + x.at.size, 0);
}
function ask(list) {
  for (let k = 0; k < 2; k++) {
    try {
      console.log("ok", show(ok(list, 1)));
    } catch (e) {
      console.log("ok", e.constructor.name);
    }
    try {
      console.log("notOk", show(notOk(list, 1)));
    } catch (e) {
      console.log("notOk", e.constructor.name);
    }
    try {
      console.log("named", show(named(list, 1)));
    } catch (e) {
      console.log("named", e.constructor.name);
    }
    try {
      console.log("typed", show(typed(list, 1)));
    } catch (e) {
      console.log("typed", e.constructor.name);
    }
    try {
      console.log("same", show(same(list, 1)));
    } catch (e) {
      console.log("same", e.constructor.name);
    }
    try {
      console.log("seven", show(seven(list, 1)));
    } catch (e) {
      console.log("seven", e.constructor.name);
    }
    try {
      console.log("missing", show(missing(list, 1)));
    } catch (e) {
      console.log("missing", e.constructor.name);
    }
    try {
      console.log("older", show(older(list, 1)));
    } catch (e) {
      console.log("older", e.constructor.name);
    }
    try {
      console.log("younger", show(younger(list, 1)));
    } catch (e) {
      console.log("younger", e.constructor.name);
    }
    try {
      console.log("kept", show(kept(list, 1)));
    } catch (e) {
      console.log("kept", e.constructor.name);
    }
    try {
      console.log("rest", show(rest(list, 1)));
    } catch (e) {
      console.log("rest", e.constructor.name);
    }
    try {
      console.log("total", show(total(list, 1)));
    } catch (e) {
      console.log("total", e.constructor.name);
    }
    try {
      console.log("most", show(most(list, 1)));
    } catch (e) {
      console.log("most", e.constructor.name);
    }
    try {
      console.log("sums", show(sums(list, 1)));
    } catch (e) {
      console.log("sums", e.constructor.name);
    }
    try {
      console.log("products", show(products(list, 1)));
    } catch (e) {
      console.log("products", e.constructor.name);
    }
    try {
      console.log("less", show(less(list, 1)));
    } catch (e) {
      console.log("less", e.constructor.name);
    }
    try {
      console.log("equal", show(equal(list, 1)));
    } catch (e) {
      console.log("equal", e.constructor.name);
    }
    try {
      console.log("ages", show(ages(list, 1)));
    } catch (e) {
      console.log("ages", e.constructor.name);
    }
    try {
      console.log("more", show(more(list, 1)));
    } catch (e) {
      console.log("more", e.constructor.name);
    }
    try {
      console.log("deep", show(deep(list, 1)));
    } catch (e) {
      console.log("deep", e.constructor.name);
    }
    try {
      console.log("depth", show(depth(list, 1)));
    } catch (e) {
      console.log("depth", e.constructor.name);
    }
  }
}
for (let round = 0; round < 3; round++) {
  for (const lacks of ["", "ok", "name", "age", "size", "at"]) {
    for (const at of [0, 5, 11]) ask(make(lacks, at));
  }
  if (round === 0) Object.assign(Part.prototype, { ok: true, name: "bz", age: 2.5, at: { size: 9 } });
  if (round === 1)
    Object.defineProperty(Part.prototype, "size", {
      get() {
        seen++;
        return 1;
      },
      set(v) {
        Object.defineProperty(this, "size", { value: v, writable: true, enumerable: true, configurable: true });
      },
      configurable: true,
    });
}
console.log(seen);
