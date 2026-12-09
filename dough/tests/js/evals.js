// What eval sees and changes, in code that has been compiled on the assumption that it changes nothing.
const out = [];
const ROUNDS = 3000;

function repeat(f) {
  let last;
  for (let i = 0; i < ROUNDS; i++) last = f(i);
  return last;
}

var factor = 2;
let offset = 1;
const fixed = 10;
function helper(x) {
  return x * factor;
}

function make(op) {
  var local = 5;
  return eval("(function (x) { return helper(x) " + op + " local + offset + fixed + Math.abs(-1); })");
}
const plus = make("+");
const minus = make("-");
const plusAgain = make("+");
out.push(repeat(plus), repeat(minus), repeat(plusAgain), plus === plusAgain);

const late = process.env.DOUGH_PROFILE === undefined;

// It assigns to what has never changed.
function useHelper(x) {
  return helper(x) + offset;
}
out.push(repeat(useHelper));
if (late) eval("factor = 3; offset = 7");
out.push(repeat(useHelper), repeat(plus));
if (late) eval("helper = function (x) { return -x; }");
out.push(repeat(useHelper), repeat(plus));

// In the middle of a loop.
function midway() {
  let sum = 0;
  for (let i = 0; i < ROUNDS; i++) {
    sum += helper(i) + offset;
    if (late && i === ROUNDS - 10) eval("offset = 100");
  }
  return sum;
}
out.push(midway());

// It adds a variable that hides another.
var hidden = "outer";
function hides(code) {
  const read = () => hidden;
  const write = v => (hidden = v);
  const add = () => (hidden += "+");
  const kind = () => typeof neverDeclared;
  const before = repeat(read) + repeat(kind);
  eval(code);
  const after = read() + kind();
  write("written");
  add();
  return [before, after, read(), delete hidden, read()].join();
}
out.push(hides("0"), hidden);
out.push(hides(late ? "var hidden = 'inner', neverDeclared = 1" : "1"), hidden);

// Between finding the variable and assigning to it.
var target = 0;
function between(code) {
  target = eval(code);
  return target;
}
out.push(repeat(() => between("1")), between(late ? "var target = 5; 6" : "2"), target);

// It declares what is there already.
(function () {
  var again = 1;
  function declared() {
    return "first";
  }
  const read = () => again + declared();
  out.push(repeat(read));
  if (late) eval("var again = 2; function declared() { return 'second'; }");
  out.push(repeat(read));
})();

// The name of a function expression gives way.
out.push(
  (function own(code) {
    const read = () => typeof own;
    const before = repeat(read);
    eval(code);
    return before + read();
  })(late ? "var own = 1" : ""),
);

// It can call what seemed to run once.
out.push(
  (function once(n) {
    var mine = n;
    const read = () => mine;
    const seen = repeat(read);
    return seen + "," + (n < (late ? 2 : 0) ? eval("once(n + 1)") : "") + read();
  })(0),
);

// Through `with`.
(function () {
  var shadowed = 1;
  const object = {};
  function read() {
    with (object) return eval("shadowed");
  }
  function write(v) {
    with (object) eval("shadowed = v");
  }
  const plain = () => shadowed;
  out.push(repeat(read), repeat(plain));
  if (late) write(2);
  out.push(read(), repeat(plain));
  if (late) object.shadowed = 3;
  if (late) write(4);
  out.push(read(), repeat(plain), object.shadowed);
})();

// Too early.
(function () {
  const early = eval("() => { try { return later; } catch (e) { return e.name; } }");
  out.push(early());
  let later = "there";
  out.push(repeat(early));
})();

// The same text in other places, scopes and modes.
function first(a) {
  return eval("(function () { return [typeof a, typeof b, this === undefined].join(); })");
}
function second(b) {
  "use strict";
  return eval("(function () { return [typeof a, typeof b, this === undefined].join(); })");
}
out.push(repeat(first(1)), repeat(second(1)), repeat((0, eval)("(function () { return [typeof a, typeof b, this === undefined].join(); })")));
function twice(a) {
  const one = eval("a");
  {
    let a = "inner";
    return one + eval("a");
  }
}
out.push(repeat(twice));
out.push(repeat(i => eval("(s => s)`a`")) === eval("(s => s)`a`"));
const fresh = () => eval("[/a/g, {}, class { static #p = 1; static has(o) { return #p in o; } }]");
const [one, other] = [fresh(), fresh()];
out.push(one[0] === other[0], one[1] === other[1], one[2].has(one[2]), one[2].has(other[2]));

// In classes, and in what eval has made.
class Base {
  name() {
    return "base";
  }
}
class Derived extends Base {
  #secret = eval("() => this.plain + 1");
  plain = 41;
  constructor() {
    eval("super()");
    this.made = eval("new.target.name");
  }
  name() {
    return eval("super.name() + this.#secret() + arguments.length");
  }
}
out.push(repeat(i => new Derived().name(i, i)), new Derived().made);
function nested(a) {
  return eval("(function (b) { return eval('(function (c) { return a + b + c + offset; })'); })")(2);
}
out.push(repeat(nested(1)));
out.push(eval("var total = 0; for (var k = 0; k < ROUNDS; k++) total += helper(k); total"), total, k);
out.push(eval("'\\08'").length);

console.log(out.join("\n"));
