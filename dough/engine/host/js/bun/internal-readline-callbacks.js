// From Bun's src/js/internal/readline/callbacks by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, { NumberIsNaN } = primordials, {
  codes: { ERR_INVALID_ARG_VALUE, ERR_INVALID_CURSOR_POS }
} = require("internal/bun/repl/node-errors"), { validateFunction } = require("internal/bun/validators"), { CSI } = require("internal/bun/readline/utils"), { kClearLine, kClearScreenDown, kClearToLineBeginning, kClearToLineEnd } = CSI;
function cursorTo(stream, x, y, callback) {
  if (callback !== void 0)
    validateFunction(callback, "callback");
  if (typeof y === "function")
    callback = y, y = void 0;
  if (NumberIsNaN(x))
    throw new ERR_INVALID_ARG_VALUE("x", x);
  if (NumberIsNaN(y))
    throw new ERR_INVALID_ARG_VALUE("y", y);
  if (stream == null || typeof x !== "number" && typeof y !== "number") {
    if (typeof callback === "function")
      process.nextTick(callback, null);
    return !0;
  }
  if (typeof x !== "number")
    throw new ERR_INVALID_CURSOR_POS;
  let data = typeof y !== "number" ? CSI`${x + 1}G` : CSI`${y + 1};${x + 1}H`;
  return stream.write(data, callback);
}
function moveCursor(stream, dx, dy, callback) {
  if (callback !== void 0)
    validateFunction(callback, "callback");
  if (stream == null || !(dx || dy)) {
    if (typeof callback === "function")
      process.nextTick(callback, null);
    return !0;
  }
  let data = "";
  if (dx < 0)
    data += CSI`${-dx}D`;
  else if (dx > 0)
    data += CSI`${dx}C`;
  if (dy < 0)
    data += CSI`${-dy}A`;
  else if (dy > 0)
    data += CSI`${dy}B`;
  return stream.write(data, callback);
}
function clearLine(stream, dir, callback) {
  if (callback !== void 0)
    validateFunction(callback, "callback");
  if (stream === null || stream === void 0) {
    if (typeof callback === "function")
      process.nextTick(callback, null);
    return !0;
  }
  let type = dir < 0 ? kClearToLineBeginning : dir > 0 ? kClearToLineEnd : kClearLine;
  return stream.write(type, callback);
}
function clearScreenDown(stream, callback) {
  if (callback !== void 0)
    validateFunction(callback, "callback");
  if (stream === null || stream === void 0) {
    if (typeof callback === "function")
      process.nextTick(callback, null);
    return !0;
  }
  return stream.write(kClearScreenDown, callback);
}
var published = {
  clearLine,
  clearScreenDown,
  cursorTo,
  moveCursor
};
__node_module__.exports = {
  clearLine,
  clearScreenDown,
  cursorTo,
  moveCursor,
  published
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/readline/callbacks.ts:
// Ported from Node.js v26.3.0 lib/internal/readline/callbacks.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
