// The two ends of standard streams and of the pipes to children.

const { Watch, READABLE, WRITABLE } = require("./loop");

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
  constructor(fd, isShared) {
    this.fd = fd;
    this.isShared = isShared;
    this.#watch = new Watch(fd, () => this.#read());
    if (fd) this.#guard = guardOf(fd);
  }
  /** Calls back once, with bytes, null at the end, or null and an error. Without a callback, it withdraws the last. */
  pull(callback) {
    this.#callback = callback;
    if (this.fd < 0) return void (callback && $prelude.soon(callback, null));
    const errno = this.#watch.hold(this.#isHeld).want(callback ? READABLE : 0);
    if (errno) $prelude.soon(() => this.#read(errno === EPERM ? undefined : errno));
  }
  #read(errno) {
    const callback = this.#callback;
    if (!callback) return void this.#watch.want(0);
    const result = errno ?? $sys.readSome(this.fd, this.isShared);
    if (result === EAGAIN) return this.pull(callback);
    // The next pull mostly comes before the next event.
    this.#callback = void this.#watch.hold(false);
    if (result.length) return callback(result);
    (this.close(), callback(null, typeof result === "number" ? failure(result, "read") : undefined));
  }
  /** Whether there was something for a reader that waits. */
  readNow() {
    return !!this.#callback && this.fd >= 0 && !!$sys.awaitChild(0, this.fd, -1, -1) && (this.#read(), true);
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
  const view =
    data instanceof Uint8Array
      ? data
      : ArrayBuffer.isView(data)
        ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
        : data instanceof ArrayBuffer && new Uint8Array(data);
  return $prelude.isHost(view) ? Buffer.from(view) : view;
}
function unusualBytesOf(data) {
  const bytes = require("node:util/types").isStringObject(data) ? Buffer.from(`${data}`) : $readableBytes(data);
  // This throws. It must not get the data, which it would print if it took them.
  const refused = data == null ? data : 0;
  return bytes ?? $inEngine("Bun.stdout").writer().write(refused);
}

/** Bun keeps a write to a child that is shorter than this until the end of the turn, and never reports its failure. */
const QUIET_WRITE = 4096;
let abandon;
class FileSink {
  #fd;
  #kind;
  #isOfChild;
  #guard;
  #watch;
  #isHeld = true;
  #isEnding = false;
  /** What has not been written yet, from an offset in the first, and the promise for that. */
  #queue = [];
  #offset = 0;
  #pending;
  #unreported = 0;
  constructor(fd, kind, isOfChild) {
    [this.#fd, this.#kind, this.#isOfChild, this.#guard] = [fd, kind, isOfChild, guardOf(fd)];
  }
  /** Returns 0 once all of it is written, or else an errno. */
  #send(bytes) {
    for (let count; this.#offset < bytes.length; this.#offset += count)
      if ((count = $sys.writeStream(this.#fd, this.#kind, bytes, this.#offset)) < 0) return count;
    return (this.#offset = 0);
  }
  #failure = errno => failure(errno, this.#kind === SOCKET ? "send" : "write");
  write(data) {
    const bytes = bytesOf(data) || unusualBytesOf(data);
    if (this.#isEnding) return true;
    this.#unreported += bytes.length;
    let errno = this.#pending ? EAGAIN : this.#send(bytes);
    if (!errno) return bytes.length;
    if (errno === EAGAIN)
      errno = (this.#watch ??= new Watch(this.#fd, () => this.#drain())).hold(this.#isHeld).want(WRITABLE);
    if (!errno) {
      this.#queue.push(typeof data === "string" ? bytes : Buffer.from(bytes));
      return (this.#pending ??= Promise.withResolvers()).promise;
    }
    this.#offset = 0;
    if (this.#isOfChild) this.#close();
    return this.#isOfChild && bytes.length < QUIET_WRITE ? bytes.length : Promise.reject(this.#failure(errno));
  }
  static {
    abandon = sink => (sink.end(), !!sink.#pending && (sink.#drain(true), true));
  }
  #drain(isLast) {
    let errno = 0;
    while (this.#queue.length && !(errno = this.#send(this.#queue[0]))) this.#queue.shift();
    if (errno === EAGAIN && !isLast) return;
    if (errno === EAGAIN) errno = -32;
    const { resolve, reject } = this.#pending;
    [this.#pending, this.#queue, this.#offset] = [undefined, [], 0];
    this.#watch.want(0);
    errno ? reject(this.#failure(errno)) : resolve(this.flush());
    if (this.#isEnding || (errno && this.#isOfChild)) this.#close();
  }
  #close() {
    if (this.#fd >= 0) $sys.closeDescriptor(this.#fd);
    [this.#fd, this.#isEnding, this.#guard.release] = [-1, true];
  }
  flush() {
    if (this.#pending || this.#fd < 0) return this.#pending?.promise;
    const count = this.#unreported;
    return ((this.#unreported = 0), count);
  }
  end() {
    const result = this.flush() ?? 0;
    return (this.#pending ? (this.#isEnding = true) : this.#close(), result);
  }
  close() {
    this.end();
  }
  start() {}
  ref() {
    ((this.#isHeld = true), this.#watch?.hold(true));
  }
  unref() {
    ((this.#isHeld = false), this.#watch?.hold(false));
  }
  _getFd() {
    return this.#fd;
  }
  get [Symbol.toStringTag]() {
    return "FileSink";
  }
}
/** It has a descriptor of its own. */
function sinkOf(original) {
  const fd = $sys.duplicateStream(original);
  if (fd < 0) throw failure(fd, "fcntl");
  return ($sys.setStreamBlocking(fd, true), new FileSink(fd, $sys.streamKind(fd), false));
}

module.exports = { FILE, PIPE, SOCKET, TERMINAL, Source, FileSink, abandon, bytesOf, guardOf, readableOf, sinkOf };
