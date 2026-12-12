// A wrapped module calls the require() of a sloppy file that reads its own `arguments`.
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
var require_name = __commonJS(function (exports) {
  exports.name = require("node:path").basename("/a/b.js");
});
console.log(require_name().name, arguments.length);
