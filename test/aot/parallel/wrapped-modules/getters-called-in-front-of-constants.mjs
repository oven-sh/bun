// Modules on a ring call functions that getters export while the body that declares them is under way: what a function reads is not initialized yet.
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all) __defProp(target, name, { get: all[name], enumerable: true });
};
const attempt = (name, run) => {
  try {
    console.log(name, run());
  } catch (error) {
    console.log(name, error.name);
  }
};
var require_shown = __commonJS(function (exports) {
  Object.defineProperty(exports, "read", { enumerable: true, get: () => read });
  Object.defineProperty(exports, "through", { enumerable: true, get: function () { return through; } });
  Object.defineProperty(exports, "constant", { enumerable: true, get: () => constant });
  require_asks_shown();
  var count = 41;
  const text = "a";
  function read() { return String(count); }
  function through() { return read() + "!"; }
  function constant() { return text; }
  console.log(read(), through(), constant());
});
var require_asks_shown = __commonJS(function (exports) {
  var shown = require_shown();
  attempt("read", () => shown.read());
  attempt("through", () => shown.through());
  attempt("constant", () => shown.constant());
});
var require_helped = __commonJS(function (exports) {
  __export(exports, { read: () => read, sum: () => sum });
  require_asks_helped();
  var count = 1;
  var flag = true;
  function read() { return flag ? "yes" : "no"; }
  function sum(x) { return x + count; }
  console.log(read(), sum(1));
});
var require_asks_helped = __commonJS(function (exports) {
  var helped = require_helped();
  attempt("read", () => helped.read());
  attempt("sum", () => helped.sum(1));
});
var require_alone = __commonJS(function (exports) {
  Object.defineProperty(exports, "read", { enumerable: true, get: () => read });
  var count = 7;
  function read() { return count; }
  console.log(read());
});
require_shown();
require_helped();
console.log(require_alone().read());
