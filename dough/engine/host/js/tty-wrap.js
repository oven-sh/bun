"use strict";
// process.binding("tty_wrap"), and what node:tty finds in native code in Bun
const STATE_SIZE = 40;

function windowSize(fd, into) {
  const size = binding.windowSize(fd | 0);
  if (size !== undefined) [into[0], into[1]] = size;
  return size !== undefined;
}

function setRawMode(fd, mode, state) {
  if (arguments.length !== 3) throw new TypeError("Expected 3 arguments");
  if (typeof fd !== "number") throw new TypeError("fd must be a number");
  mode |= 0;
  if (!(state instanceof Uint8Array) || state.length < STATE_SIZE) throw new TypeError("state must be a Uint8Array of rawModeStateSize bytes");
  return binding.setRawMode(fd | 0, mode, state);
}

class TTYWrap {
  #fd;
  #state = new Uint8Array(STATE_SIZE);

  constructor(fd) {
    if (arguments.length < 1) throw new TypeError("Expected at least 1 argument");
    this.#fd = fd | 0;
    if (this.#fd < 0) throw new TypeError("fd must be a positive number");
    if (!binding.isatty(this.#fd)) throw new TypeError(`fd${this.#fd} is not a tty`);
  }

  getWindowSize(into) {
    if (arguments.length === 0) throw new TypeError("getWindowSize requires 1 argument (an array)");
    if (Object(this) !== this || !(#fd in this)) throw new TypeError("TTY.getWindowSize expects a TTYWrapObject as this");
    if (!Array.isArray(into) || into.length < 2) throw new TypeError("getWindowSize expects an array");
    return windowSize(this.#fd, into);
  }

  setRawMode() {
    if (arguments.length === 0) throw new TypeError("setRawMode requires 1 argument (a number)");
    if (Object(this) !== this || !(#fd in this)) throw new TypeError("TTY.setRawMode expects a TTYWrapObject as this");
    if (typeof arguments[0] !== "number") throw new TypeError("mode must be a number");
    return binding.setRawMode(this.#fd, arguments[0] | 0, this.#state);
  }
}
delete TTYWrap.prototype.constructor;
for (const name of ["getWindowSize", "setRawMode"]) Object.defineProperty(TTYWrap.prototype, name, { __proto__: null, enumerable: true, configurable: false });
Object.defineProperty(TTYWrap.prototype, Symbol.toStringTag, { __proto__: null, value: "LibuvStreamWrap", configurable: true });

const isatty = (...given) => given.length > 0 && (given[0] = +given[0] | 0) >= 0 && binding.isatty(given[0]);
exports.isTTY = isatty;
Object.defineProperty(exports, "TTY", { __proto__: null, value: TTYWrap });
Object.defineProperty(exports, "functions", {
  __proto__: null,
  value: { isatty, setRawMode, getWindowSize: windowSize, rawModeStateSize: STATE_SIZE },
});
