var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) =>
  function __require() {
    try {
      return (mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports);
    } catch (e) {
      throw ((mod = 0), e);
    }
  };
var runs = 0;
var require_x = __commonJS({
  "x.js"(exports) {
    if (runs++ < 1) throw new Error("first");
    exports.ok = true;
  },
});
(function retry(left) {
  try {
    console.log(require_x().ok);
  } catch {
    if (left) retry(left - 1);
  }
})(1);
