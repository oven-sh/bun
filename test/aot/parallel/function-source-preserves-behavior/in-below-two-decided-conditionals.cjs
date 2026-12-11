// Two nested conditionals leave the text of a function, and the `in` that they held comes to stand in the head of a loop.
const cases = [
  function (a, o) { for (var has = true ? true ? "x" in o : 1 : 2; ; ) return has; },
  function (a, o) { for (true ? true ? a = "y" in o : 1 : 2; ; ) return a; },
  function (a, o) { for (var has = a ? true ? "x" in o : 1 : 2; ; ) return has; },
  function (a, o) { for (var has = true ? false && "x" in o : 1; ; ) return has; },
  function (a, o) { for (var has = true ? true ? true || "x" in o : 1 : 2; ; ) return has; },
  function (a, o) { for (var has = true ? true ? true && "x" in o : 1 : 2; ; ) return has; },
];
const make = () => ({ x: 1, isCalledOnObject() { return this?.x === 1; } });
for (const f of cases) console.log(f(1, make()), new Function("return (" + f + ")")()(1, make()));
module.exports = {};
