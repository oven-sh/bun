// Ported from Node.js v26.3.0 lib/internal/readline/promises.js for Bun's node:repl.
// Attribution: derived from Node.js, MIT licensed (Node.js contributors).
// prettier-ignore
const primordials = require("internal/repl/node-primordials");
const checkCaller = USES_THREADS ? require("internal/threads").checkCaller : (undefined as never);
var __node_module__ = { exports: {} as Exports };

const { ArrayPrototypeJoin, ArrayPrototypePush, Promise } = primordials;

const { CSI } = require("internal/readline/utils");
const { validateBoolean, validateInteger } = require("internal/validators");
const {
  codes: { ERR_INVALID_ARG_TYPE },
} = require("internal/repl/node-errors");
// Inlined from node-shims (which eagerly loads node:{util,module,path,vm}).
const isWritable = (stream: { write?: unknown } | null | undefined) => typeof stream?.write === "function";

const { kClearToLineBeginning, kClearToLineEnd, kClearLine, kClearScreenDown } = CSI;

class Readline {
  #autoCommit = false;
  #stream: $Node.Writable;
  #todo: string[] = [];

  constructor(stream: $Node.Writable, options: { autoCommit?: boolean } | undefined = undefined) {
    if (!isWritable(stream)) throw new ERR_INVALID_ARG_TYPE("stream", "Writable", stream);
    if (USES_THREADS) require("internal/threads").checkDestination(stream);
    if (USES_THREADS) (this as any).$owningThread = require("internal/threads").becomeOwner();
    this.#stream = stream;
    if (options?.autoCommit != null) {
      validateBoolean(options.autoCommit, "options.autoCommit");
      this.#autoCommit = options.autoCommit;
    }
  }

  /**
   * Moves the cursor to the x and y coordinate on the given stream.
   * @param {integer} x
   * @param {integer} [y]
   * @returns {Readline} this
   */
  cursorTo(x: number, y: number | undefined = undefined) {
    if (USES_THREADS) checkCaller(this, "A Readline");
    validateInteger(x, "x");
    if (y != null) validateInteger(y, "y");

    const data = y == null ? CSI`${x + 1}G` : CSI`${y + 1};${x + 1}H`;
    if (this.#autoCommit) process.nextTick(() => this.#stream.write(data));
    else ArrayPrototypePush(this.#todo, data);

    return this;
  }

  /**
   * Moves the cursor relative to its current location.
   * @param {integer} dx
   * @param {integer} dy
   * @returns {Readline} this
   */
  moveCursor(dx: number, dy: number) {
    if (USES_THREADS) checkCaller(this, "A Readline");
    if (dx || dy) {
      validateInteger(dx, "dx");
      validateInteger(dy, "dy");

      let data = "";

      if (dx < 0) {
        data += CSI`${-dx}D`;
      } else if (dx > 0) {
        data += CSI`${dx}C`;
      }

      if (dy < 0) {
        data += CSI`${-dy}A`;
      } else if (dy > 0) {
        data += CSI`${dy}B`;
      }
      if (this.#autoCommit) process.nextTick(() => this.#stream.write(data));
      else ArrayPrototypePush(this.#todo, data);
    }
    return this;
  }

  /**
   * Clears the current line the cursor is on.
   * @param {-1|0|1} dir Direction to clear:
   *   -1 for left of the cursor
   *   +1 for right of the cursor
   *   0 for the entire line
   * @returns {Readline} this
   */
  clearLine(dir: number) {
    if (USES_THREADS) checkCaller(this, "A Readline");
    validateInteger(dir, "dir", -1, 1);

    const data = dir < 0 ? kClearToLineBeginning : dir > 0 ? kClearToLineEnd : kClearLine;
    if (this.#autoCommit) process.nextTick(() => this.#stream.write(data));
    else ArrayPrototypePush(this.#todo, data);
    return this;
  }

  /**
   * Clears the screen from the current position of the cursor down.
   * @returns {Readline} this
   */
  clearScreenDown() {
    if (USES_THREADS) checkCaller(this, "A Readline");
    if (this.#autoCommit) {
      process.nextTick(() => this.#stream.write(kClearScreenDown));
    } else {
      ArrayPrototypePush(this.#todo, kClearScreenDown);
    }
    return this;
  }

  /**
   * Sends all the pending actions to the associated `stream` and clears the
   * internal list of pending actions.
   * @returns {Promise<void>} Resolves when all pending actions have been
   *   flushed to the associated `stream`.
   */
  commit() {
    if (USES_THREADS) checkCaller(this, "A Readline");
    return new Promise<unknown>(resolve => {
      this.#stream.write(ArrayPrototypeJoin(this.#todo, ""), resolve);
      this.#todo = [];
    });
  }

  /**
   * Clears the internal list of pending actions without sending it to the
   * associated `stream`.
   * @returns {Readline} this
   */
  rollback() {
    if (USES_THREADS) checkCaller(this, "A Readline");
    this.#todo = [];
    return this;
  }
}

interface Exports {
  Readline: typeof Readline;
}

__node_module__.exports = {
  Readline,
};

export default __node_module__.exports;
