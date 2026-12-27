import { sep } from "node:path";

function forBrowserify() {
  exports.sep = sep;
}

(function (root, factory) {
  if (typeof define === "function" && define.amd) define(["exports"], factory);
  else if (typeof exports === "object") factory(exports);
  else factory((root.guarded = {}));
})(globalThis, function (out) {
  out.name = "guarded";
});

console.log(typeof forBrowserify, typeof module, globalThis.guarded.name);
