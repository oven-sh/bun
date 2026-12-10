// The operand that `toString()` leaves out is what ended a statement without a semicolon.
const cases = [
  function (a, o) { const b = true ? a : () => {}
    (a++)
    return [a, b]; },
  function (a, o) { const b = true ? a : () => {} // a comment
    [a] = [5]
    return [a, b]; },
  function (a, o) { const b = true ? a : () => {}
    -a++
    return [a, b]; },
  function (a, o) { return new (class { b = true ? a : () => {}
    *steps() {} })().b; },
  function (a, o) { return [true ? a : o
--> a comment
    , 2]; },
];
const make = () => ({ x: 1, isCalledOnObject() { return this?.x === 1; } });
for (const f of cases) console.log(f(1, make()), new Function("return (" + f + ")")()(1, make()));
module.exports = {};
