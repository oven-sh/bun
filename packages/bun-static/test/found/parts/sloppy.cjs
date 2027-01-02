var readers = [];
(function (n) {
  readers.push(() => n);
  if (n) arguments.callee(n - 1);
})(2);
console.log("a function that finds itself runs more than once:", readers.map(f => f()).join());
module.exports = readers;
