// An untyped package and a program of it (lists): a list changed by splices in loops: moves, replaces, windows, undo; lists of lists flattened; array-likes and sparse lists
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
var lists = [
  [3, 1, 3, 2, 1],
  ["a", "b", "a"],
  [1.5, 2, 1.5, -0, 0, NaN, NaN],
  [],
  [[1, [2, [3, [4]]]], 5, [[]]],
  [1, , 3, , 5],
  [null, undefined, null, {}],
  "text".split(""),
  [1n, 1, 1n],
];
for (var n = 0; n < 4; n++)
  lists.forEach(function (l, i) {
    var c = l.slice(0, l.length - (n === 3 ? 1 : 0));
    if (n === 2) c.push(c[0], "last");
    say(
      n,
      i,
      lib.unique(c.slice()).map(String).join(),
      lib.drop(c.slice(), c[0]).map(String).join(),
      JSON.stringify(lib.flatten(c, n - 1).map(String)),
      JSON.stringify(c.flat(n).map(String)),
      lib
        .chunk(c, n + 1)
        .map(function (x) {
          return x.length;
        })
        .join(""),
      lib.merge(c, lists[(i + 1) % 9]).length,
      [].concat(c, 1, [2]).length,
      1 in c,
      c.lastIndexOf(c[0]),
      c.copyWithin(0, 2).map(String).join(),
    );
  });
try {
  lib.unique(Object.freeze([1, 1]));
} catch (x) {
  say(x.name);
}
var like = { 0: "a", 1: "b", 2: "c", length: 3 };
say(
  Array.prototype.splice.call(like, 1, 1, "X", "Y").join(),
  JSON.stringify(like),
  [1, 2, 3].toSpliced(1, 1).join(),
  [5].splice(0, 1, 6, 7).join(),
  [1, 2].splice().length,
  [1, 2].splice(undefined).join(),
  [1, 2, 3].splice(1, undefined).length,
);
