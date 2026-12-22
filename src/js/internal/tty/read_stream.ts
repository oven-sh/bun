// tty.ReadStream, which process.stdin is as well. process.stdin has a way of its own to read, so what reads a terminal for other streams
// is not loaded here: node:tty brings it when a program asks for the class. A compiled program that only uses process.stdin has no such code.
const {
  setRawMode: ttySetMode,
  isatty,
  pathOfTerminal,
  rawModeStateSize,
}: {
  /** The errno, or 0. */
  setRawMode(fd: number | null, flag: boolean, state: Uint8Array): number;
  isatty(fd: unknown): boolean;
  /** Where to open the terminal again for reads that can be cancelled. */
  pathOfTerminal(fd: number | null): string | undefined;
  rawModeStateSize: number;
} = $cpp("ProcessBindingTTYWrap.cpp", "createBunTTYFunctions");

// libuv stores the mode and the saved termios on each uv_tty_t, so a stream
// going back to cooked never disturbs another one on the same terminal. Keep
// that state per ReadStream rather than per process.
const kRawModeState = Symbol("rawModeState");
const kTerminal = Symbol("terminal");
const kIsUnref = Symbol("isUnref");

type DoneCallback = (error?: Error | null) => void;

declare global {
  namespace $Node {
    interface TTYReadStream extends ReadStream {
      isRaw: boolean;
      isTTY: boolean;
      /** On `process.stdin`, which is a native readable. */
      $bunNativePtr?: $Bindgen.FileInternalReadableStreamSource;
      [kRawModeState]?: Uint8Array;
      /** `null` if it reads from its descriptor like a file. */
      [kTerminal]?: Terminal | null;
      [kIsUnref]?: boolean;
      ref(): this;
      unref(): this;
      setRawMode(flag: boolean): this;
    }
  }
}

let isSetUp = false;
let loadTerminal: (() => (typeof import("./terminal"))["default"]) | undefined;
let classOfProgram: (() => typeof ReadStream) | undefined;

function setTerminalLoader(load: NonNullable<typeof loadTerminal>) {
  loadTerminal = load;
}

/** For `tty.ReadStream`, which a program can replace. */
function setClassOfProgram(get: () => unknown) {
  classOfProgram = get as typeof classOfProgram;
}

/** What `tty.ReadStream` is, without asking node:tty for it. */
function getReadStreamOfStdin() {
  return classOfProgram === undefined ? getReadStream() : classOfProgram();
}

function ReadStream(this: $Node.TTYReadStream, fd: number | null): void {
  if (!(this instanceof ReadStream)) {
    return new ReadStream(fd) as any;
  }
  require("internal/fs/streams").ReadStream.$apply(this as any, ["", { fd }]);
  this.isRaw = false;
  // Only set isTTY to true if the fd is actually a TTY
  this.isTTY = isatty(fd);
  if (this.isTTY) loadTerminal?.();
}

// The class stands below fs.ReadStream, and internal/fs/streams loads node:stream. So it is put there when it is first read.
function getReadStream() {
  if (isSetUp) return ReadStream;
  isSetUp = true;
  $toClass(ReadStream, "ReadStream", require("internal/fs/streams").ReadStream);
  Object.defineProperty(ReadStream, "prototype", prototypeOfReadStream);
  return ReadStream;
}

const prototypeOfReadStream = {
  get() {
    const Prototype = Object.create(require("internal/fs/streams").ReadStream.prototype);

    // Add ref/unref methods to make tty.ReadStream behave like Node.js
    // where TTY streams have socket-like behavior
    Prototype.ref = function (this: $Node.TTYReadStream) {
      // Get the underlying native stream source if available
      const source = this.$bunNativePtr ?? this[kTerminal]?.source;
      this[kIsUnref] = false;
      if (source?.updateRef) {
        source.updateRef(true);
      }
      return this;
    };

    Prototype.unref = function (this: $Node.TTYReadStream) {
      // Get the underlying native stream source if available
      const source = this.$bunNativePtr ?? this[kTerminal]?.source;
      this[kIsUnref] = true;
      if (source?.updateRef) {
        source.updateRef(false);
      }
      return this;
    };

    Prototype.setRawMode = function (this: $Node.TTYReadStream, flag: boolean) {
      flag = !!flag;

      if (process.platform === "win32" && this.fd !== 0) {
        this.emit("error", new Error("setRawMode failed because it was called on something that is not a TTY"));
        return this;
      }

      const state = (this[kRawModeState] ??= new Uint8Array(rawModeStateSize));
      const err = ttySetMode(this.fd, flag, state);
      if (err) {
        this.emit("error", new Error("setRawMode failed with errno: " + err));
        return this;
      }

      this.isRaw = flag;

      return this;
    };

    Prototype._read = function (this: $Node.TTYReadStream, size: number) {
      let terminal = this[kTerminal];
      if (terminal === undefined) {
        const path = loadTerminal !== undefined && this.isTTY ? pathOfTerminal(this.fd) : undefined;
        terminal = path === undefined ? null : loadTerminal!().open(path, !this[kIsUnref]);
        this[kTerminal] = terminal;
      }
      if (terminal === null) return require("internal/fs/streams").ReadStream.prototype._read.$call(this, size);
      loadTerminal!().read(this, terminal);
    };

    Prototype._destroy = function (this: $Node.TTYReadStream, err: Error | null, cb: DoneCallback) {
      const terminal = this[kTerminal];
      if (terminal) loadTerminal!().cancel(terminal);
      if (isStdio(this.fd)) return cb(err);
      require("internal/fs/streams").ReadStream.prototype._destroy.$call(this, err, cb);
    };

    Object.defineProperty(ReadStream, "prototype", { value: Prototype });

    return Prototype;
  },
  enumerable: true,
  configurable: true,
};

// Node's tty streams wrap a libuv TTY handle, and closing one never closes descriptors 0-2.
function isStdio(fd: number | null) {
  return fd != null && fd <= 2;
}

export default { getReadStream, getReadStreamOfStdin, setClassOfProgram, setTerminalLoader };
