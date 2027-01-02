function tail() {
  var arguments = [].slice.call(arguments, 1);
  return { arguments };
}
function twice(eval, x) {
  return eval(eval(x));
}
module.exports = [tail(1, 2), twice(Math.sqrt, 16), eval("require")("./plugins/one.cjs")];
