// From Bun's src/js/internal/readline/promises by tools/port-node.ts
"use strict";
var primordials = require("internal/bun/repl/node-primordials"), __node_module__ = { exports: {} }, { ArrayPrototypeJoin, ArrayPrototypePush, Promise: Promise2 } = primordials, { CSI } = require("internal/bun/readline/utils"), { validateBoolean, validateInteger } = require("internal/bun/validators"), {
  codes: { ERR_INVALID_ARG_TYPE }
} = require("internal/bun/repl/node-errors"), isWritable = (stream) => typeof stream?.write === "function", { kClearToLineBeginning, kClearToLineEnd, kClearLine, kClearScreenDown } = CSI;

class Readline {
  #autoCommit = !1;
  #stream;
  #todo = [];
  constructor(stream, options = void 0) {
    if (!isWritable(stream))
      throw new ERR_INVALID_ARG_TYPE("stream", "Writable", stream);
    if (this.#stream = stream, options?.autoCommit != null)
      validateBoolean(options.autoCommit, "options.autoCommit"), this.#autoCommit = options.autoCommit;
  }
  cursorTo(x, y = void 0) {
    if (validateInteger(x, "x"), y != null)
      validateInteger(y, "y");
    let data = y == null ? CSI`${x + 1}G` : CSI`${y + 1};${x + 1}H`;
    if (this.#autoCommit)
      process.nextTick(() => this.#stream.write(data));
    else
      ArrayPrototypePush(this.#todo, data);
    return this;
  }
  moveCursor(dx, dy) {
    if (dx || dy) {
      validateInteger(dx, "dx"), validateInteger(dy, "dy");
      let data = "";
      if (dx < 0)
        data += CSI`${-dx}D`;
      else if (dx > 0)
        data += CSI`${dx}C`;
      if (dy < 0)
        data += CSI`${-dy}A`;
      else if (dy > 0)
        data += CSI`${dy}B`;
      if (this.#autoCommit)
        process.nextTick(() => this.#stream.write(data));
      else
        ArrayPrototypePush(this.#todo, data);
    }
    return this;
  }
  clearLine(dir) {
    validateInteger(dir, "dir", -1, 1);
    let data = dir < 0 ? kClearToLineBeginning : dir > 0 ? kClearToLineEnd : kClearLine;
    if (this.#autoCommit)
      process.nextTick(() => this.#stream.write(data));
    else
      ArrayPrototypePush(this.#todo, data);
    return this;
  }
  clearScreenDown() {
    if (this.#autoCommit)
      process.nextTick(() => this.#stream.write(kClearScreenDown));
    else
      ArrayPrototypePush(this.#todo, kClearScreenDown);
    return this;
  }
  commit() {
    return new Promise2((resolve) => {
      this.#stream.write(ArrayPrototypeJoin(this.#todo, ""), resolve), this.#todo = [];
    });
  }
  rollback() {
    return this.#todo = [], this;
  }
}
__node_module__.exports = {
  Readline
};
var in_default = __node_module__.exports;
module.exports = in_default;

// From src/js/internal/readline/promises.ts:
// Ported from Node.js v26.3.0 lib/internal/readline/promises.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
