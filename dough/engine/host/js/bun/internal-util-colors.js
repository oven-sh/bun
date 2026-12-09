// From Bun's src/js/internal/util/colors by tools/port-node.ts
"use strict";
var exports = {
  blue: "",
  green: "",
  white: "",
  red: "",
  hasColors: !1,
  shouldColorize(stream) {
    if (process.env.FORCE_COLOR !== void 0)
      return require("internal/bun/tty").getColorDepth(process.env) > 2;
    return stream?.isTTY && (typeof stream.getColorDepth === "function" ? stream.getColorDepth() > 2 : !0);
  },
  refresh() {
    if (exports.shouldColorize(process.stderr))
      exports.blue = "\x1B[34m", exports.green = "\x1B[32m", exports.white = "\x1B[39m", exports.red = "\x1B[31m", exports.hasColors = !0;
    else
      exports.blue = "", exports.green = "", exports.white = "", exports.red = "", exports.hasColors = !1;
  }
};
binding.whenAskedFor(exports.refresh);
var in_default = exports;
module.exports = in_default;

// From src/js/internal/util/colors.ts:
// Taken from Node - lib/internal/util/colors.js
