// An untyped package and a program of it (calls): functions with defaults, missing arguments and callbacks that take less or more than they are given
const lib = require("./index.js");
function say() {
  console.log(Array.prototype.join.call(arguments, " "));
}
const L = lib,
  forms = [
    () => L.range(5),
    () => L.range(2, 5),
    () => L.range(5, 2),
    () => L.range(0, 1, 0.25),
    () => L.range(3, undefined),
    () => L.range(1, 4, undefined, (x, i) => x * i),
    () => [1, 22, 333].map(L.pad),
    () => ["a", "b"].map((x, i) => L.pad(x, 4, ".", i)),
    () => [0.5, -1, 2].map(x => L.clamp(x)),
    () => [1, 5, 9].map(L.clamp),
    () => L.join([1, 2, 3]),
    () => L.join([1, 2], undefined, { prefix: "<", suffix: ">" }),
    () => L.join("abc".split(""), "-", { prefix: "|", limit: 2, map: x => x.toUpperCase() }),
    () => ["1", "2", "3"].map(parseInt),
    () => ["10", "10", "10"].map(Number),
    () => L.make(),
    () => L.make({ a: 5, c: { d: 0, e: 1 }, q: 2 }, [1, undefined, 3, 4]),
    () => L.make({ b: null }, "xyz", "z"),
    () => L.over(),
    () => L.over(1),
    () => L.over(1, 2, "x"),
    () => L.reduce([1, 2, 3], (a, b) => a + b),
    () => L.reduce([1, 2], (a, b, i, l) => a + b * i + l.length, ">"),
    () => L.reduce([], (a, b) => a, undefined),
    () => L.reduce([]),
    () => L.make(null),
    () => L.make({}, {}),
    () => L.make.length + L.range.length,
  ];
for (let n = 0; n < 3; n++)
  forms.forEach((f, i) => {
    let r;
    try {
      r = f();
      r = Array.isArray(r) ? r.map(x => (Object.is(x, -0) ? "-0" : x)).join() : r;
    } catch (e) {
      r = e.name;
    }
    say(n, i, r);
  });
