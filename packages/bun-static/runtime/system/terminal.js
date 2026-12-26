// Bun.Terminal, over Bun's own way to open one.

const { Watch, READABLE, WRITABLE } = require("./loop");
const { asInterface, constructInEngine, hide, joinBytes, viewOf } = require("./interfaces");

const EAGAIN = -11;
const sizeOr = (n, usual) => ((n |= 0) > 0 && n <= 65535 ? n : usual);
const KEYS = ["cols", "rows", "name", "data", "exit", "drain"];

let slaveOf;
class Terminal {
  #master;
  #slave;
  #watch;
  #callbacks;
  #unsent = [];
  #owesDrain = false;
  #mode = Buffer.alloc($sys.terminalStateSize());
  constructor(options = undefined) {
    const { cols, rows, name = "", data, exit, drain } = options ?? {};
    const isUsual =
      $isObject(options) &&
      Object.keys(options).every(key => KEYS.includes(key)) &&
      typeof name === "string" &&
      /^[ -~]{0,128}$/.test(name);
    const ends = isUsual && !$isInModuleGraph() && $sys.openTerminal(sizeOr(cols, 80), sizeOr(rows, 24));
    if (!ends) return constructInEngine(Terminal, new.target, [options], "Bun.Terminal");
    [this.#master, this.#slave, this.#callbacks] = [...ends, { data, exit, drain }];
    (this.#watch = new Watch(this.#master, events => this.#onEvents(events))).want(READABLE);
  }
  #tell(name, ...args) {
    if (typeof this.#callbacks[name] === "function") this.#callbacks[name].call(this, this, ...args);
  }
  #onEvents(events) {
    if (events & WRITABLE && this.#flush()) ((this.#owesDrain = false), this.#tell("drain"));
    const bytes = this.closed ? EAGAIN : $sys.readSome(this.#master);
    if (bytes !== EAGAIN) bytes.length ? this.#tell("data", bytes) : this.#close(+(bytes < 0));
  }
  /** Whether nothing is left. */
  #flush() {
    for (let bytes; (bytes = this.#unsent[0]);) {
      const count = $sys.writeSome(this.#master, bytes, 0);
      if (count < 0) return (count === EAGAIN ? this.#watch.want(READABLE | WRITABLE) : this.#close(0), false);
      count < bytes.length ? (this.#unsent[0] = bytes.subarray(count)) : this.#unsent.shift();
    }
    return (this.#watch.want(READABLE), true);
  }
  #close(code) {
    if (this.closed) return;
    (this.#watch.want(0), $sys.closeDescriptor(this.#master), $sys.closeDescriptor(this.#slave));
    [this.#master, this.#slave, this.#unsent] = [-1, -1, []];
    this.#tell("exit", code, null);
  }
  #checkOpen() {
    if (this.closed) throw new Error("Terminal is closed");
  }

  get closed() {
    return this.#master < 0;
  }
  close() {
    this.#close(0);
  }
  ref() {
    this.#watch.hold(true);
  }
  unref() {
    this.#watch.hold(false);
  }
  resize(cols = undefined, rows) {
    this.#checkOpen();
    for (const [name, n] of Object.entries({ cols, rows }))
      if (typeof n !== "number" || !sizeOr(n)) throw new Error(`resize() requires valid ${name} argument`);
    if (!$sys.resizeTerminal(this.#master, cols | 0, rows | 0)) throw new Error("Failed to resize terminal");
  }
  setRawMode(isRaw = false) {
    this.#checkOpen();
    if ($sys.setTerminalMode(this.#master, +!!isRaw, this.#mode)) throw new Error("Failed to set raw mode");
  }
  write(data = undefined) {
    this.#checkOpen();
    if (data == null) throw new Error("write() requires data argument");
    if (typeof data !== "string" && !viewOf(data)) throw new Error("write() argument must be a string or ArrayBuffer");
    const bytes = joinBytes([data]);
    if (!bytes.length || this.#unsent.push(bytes) > 1 || !this.#flush()) return bytes.length;
    // Bun keeps less than a page until the next turn, so "drain" follows that too.
    if ((this.#owesDrain ||= bytes.length < 4096)) this.#watch.want(READABLE | WRITABLE);
    return bytes.length;
  }
  static {
    slaveOf = o => ($isObject(o) && #slave in o ? o.#slave : undefined);
    for (const [n, name] of ["input", "output", "control", "local"].entries())
      Object.defineProperty(this.prototype, `${name}Flags`, {
        get() {
          return $sys.terminalFlags(this.#master, n, -1);
        },
        set(flags) {
          $sys.terminalFlags(this.#master, n, (flags = +flags) < 2 ** 32 ? Math.max(flags, 0) : 2 ** 32 - 1);
        },
        configurable: true,
      });
    const dispose = async function () {
      ((this.#callbacks = {}), this.close());
    };
    hide(
      this.prototype,
      Symbol.asyncDispose,
      Object.defineProperty(dispose, "name", { value: "[Symbol.asyncDispose]" }),
    );
  }
}
$provide(
  "Bun.Terminal",
  asInterface(Terminal, o => slaveOf(o) !== undefined),
);

module.exports = { slaveOf };
