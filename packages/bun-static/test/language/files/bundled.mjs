// As an earlier run of a bundler has left it.
var __commonJS = (cb, mod) => () => (mod || cb((mod = { exports: {} }).exports, mod), mod.exports);
var __toESM = (mod, isNodeMode) => (isNodeMode ? { default: mod } : mod);
var require_inner = __commonJS(function (exports) {
  exports.default = 1;
  exports.isStrict = function () {
    return this === undefined;
  };
});
export const { isStrict } = require_inner();
export const marked = typeof __toESM(require_inner(), 1).default;
