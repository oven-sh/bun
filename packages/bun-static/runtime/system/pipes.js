// The reading end of standard streams and of the pipes to children. sinks.js has the other.

const { Watch, READABLE } = require("./loop");

/** As "StreamKind". */
const [FILE, PIPE, SOCKET, TERMINAL] = [0, 1, 2, 3];
const [EPERM, EAGAIN] = [-1, -11];
const failure = (errno, syscall) => require("./errors").systemError(errno, syscall);
/** Closes a descriptor whose owner is gone. */
const guardOf = fd => $prelude.whenUnused(() => $sys.closeDescriptor(fd));

/** It only reads what has been asked for. */
class Source {
  #callback;
  #watch;
  #guard;
  #isHeld = true;
  /** The most that a read takes. */
  limit;
  lastSize = 0;
  /** It gets "noteLag" for input without a read, and "goOn" for a read that does not keep the process alive. */
  observer;
  constructor(fd, isShared) {
    this.fd = fd;
    this.isShared = isShared;
    this.#watch = new Watch(fd, () => this.#read());
    if (fd) this.#guard = guardOf(fd);
  }
  /** Asks for "noteLag" before the first read. */
  watch() {
    if (!this.#callback && this.fd >= 0) this.#watch.hold(false).want(READABLE);
  }
  isReadable() {
    return this.fd >= 0 && !!$sys.awaitChild(0, this.fd, -1, -1);
  }
  /** Whether there is a read that does not keep the process alive. */
  get waitsInBackground() {
    return !!this.#callback && !this.#isHeld;
  }
  /** Calls back once, with bytes, null at the end, or null and an error. Without a callback, it withdraws the last. */
  pull(callback) {
    this.#callback = callback;
    if (this.fd < 0) return void (callback && $prelude.soon(callback, null));
    const errno = this.#watch.hold(this.#isHeld).want(callback ? READABLE : 0);
    if (errno) $prelude.soon(() => this.#read(errno === EPERM ? undefined : errno));
    if (!this.#isHeld) this.observer?.goOn();
  }
  #read(errno) {
    const callback = this.#callback;
    if (!callback) return (this.#watch.want(0), this.observer?.noteLag());
    const result = errno ?? $sys.readSome(this.fd, this.isShared, false, this.limit);
    if (result === EAGAIN) return this.pull(callback);
    // The next pull mostly comes before the next event.
    this.#callback = void this.#watch.hold(false);
    if (typeof result !== "number" && (this.lastSize = result.length)) return callback(result);
    (this.close(), callback(null, typeof result === "number" ? failure(result, "read") : undefined));
  }
  /** Whether there was something for a reader that waits. */
  readNow() {
    return !!this.#callback && this.isReadable() && (this.#read(), true);
  }
  hold(isHeld) {
    this.#watch.hold((this.#isHeld = isHeld) && !!this.#callback);
  }
  close() {
    this.#callback = void this.#watch.want(0);
    if (this.fd > 0) ($sys.closeDescriptor(this.fd), (this.#guard.release = undefined));
    this.fd = -1;
  }
}

/** As internal/streams/native-readable makes it. */
function readableOf(source) {
  if ($prelude.isHost(source)) return __annotations.engineCall("node:stream", "Readable.fromWeb", source);
  const stream = new (require("node:stream").Readable)({});
  const take = (bytes, error) => (error ? stream.destroy(error) : stream.push(bytes));
  let holds = 0;
  stream._read = () => source.pull(take);
  stream._destroy = (error, callback) => {
    const state = (source.close(), stream._readableState);
    if (state.flowing && !state.ended && !state.sync) state.buffer.length = state.bufferIndex = state.length = 0;
    if (callback) process.nextTick(callback, error);
  };
  stream.ref = () => void (holds++ === 0 && source.hold(true));
  stream.unref = () => void (holds-- === 1 && source.hold(false));
  return stream;
}

function bytesOf(data) {
  if (typeof data === "string") return Buffer.from(data);
  if (!$prelude.isHost(data)) return $readableBytes(data);
  const view =
    data instanceof Uint8Array
      ? data
      : ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : data instanceof ArrayBuffer && new Uint8Array(data);
  return $prelude.isHost(view) && !$hugeBytes(view) ? Buffer.from(view) : view;
}
module.exports = { FILE, PIPE, SOCKET, TERMINAL, Source, bytesOf, guardOf, readableOf };
