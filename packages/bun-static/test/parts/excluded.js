// Inlined code that has proofs about its operand, and gets one that they leave out. With an argument, it tries to reach that code.
class Box {
  constructor(n) {
    this.n = n;
  }
  toString() {
    return this.n;
  }
  visit(f) {
    return this.n < 0 ? 0 : f();
  }
}
function read(o) {
  return typeof o === "function" ? 0 : o.a;
}
function write(o) {
  return typeof o === "function" ? 0 : (o.a = 1);
}
function length(o) {
  return typeof o === "function" ? 0 : o.length;
}
function guessed(o, isUsed) {
  return isUsed ? o.toString() : 0;
}
// The version that has been recorded has another callee.
const IS_OLD = false;
function outdated(o) {
  return o.visit();
}
function method(o, isUsed) {
  return isUsed ? o.own() : 0;
}
function call(f, isUsed) {
  return isUsed ? f() : 0;
}
const holder = held => ({
  held,
  own() {
    return this.held;
  },
});
const constant = n => () => n;
// The audit stops at the first fault of a function.
const CASES = [
  n => read({ a: n }) + read(String),
  n => write({ a: n }) + write(String),
  n => length("text " + n) + length(String),
  (n, isUsed) => guessed(new Box(n), true) + guessed(Array.prototype, isUsed),
  (n, isUsed) => method(holder(n), true) + method(1.5, isUsed),
  (n, isUsed) => method(holder(n), true) + method(n | 0, isUsed),
  (n, isUsed) => call(constant(n), true) + call(n > 3, isUsed),
  n => new Box(n).visit(() => n),
  (_, isUsed) => outdated(IS_OLD ? new Box(-1) : isUsed ? { visit: () => 1 } : { visit: () => 2 }),
];
setTimeout(() => {
  const isUsed = process.argv.length > 2;
  for (const f of CASES)
    try {
      let last;
      for (let n = 0; n < 30000; n++) last = f(n, isUsed);
      console.log(last);
    } catch (error) {
      console.log(error.name);
    }
});
export {};
