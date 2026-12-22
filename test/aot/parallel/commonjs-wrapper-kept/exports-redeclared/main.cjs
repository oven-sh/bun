var exports;
console.log(typeof exports, exports === module.exports);
function sum(a, b) {
  return a + b;
}
console.log(sum.apply(undefined, [1, 2]), sum.bind(undefined, 1)(2));
