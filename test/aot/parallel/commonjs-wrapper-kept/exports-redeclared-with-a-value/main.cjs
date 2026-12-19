// `var exports` first holds what the wrapper hands in, and then its initializer.
var exports = Object.freeze({ a: 1 });
function read() {
  return exports.a;
}
console.log(read());
