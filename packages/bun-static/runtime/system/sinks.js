// FileSink, as in FileSink.rs and PipeWriter.rs: for file.writer(), the standard streams and the input of a child.

const { Watch, WRITABLE } = require("./loop");
const { FILE, TERMINAL, guardOf, unguard } = require("./pipes");

const [ENOENT, EBADF, EAGAIN, EINVAL, EPIPE, ECONNRESET, ENOTCONN] = [-2, -9, -11, -22, -32, -104, -107];
const failure = (errno, syscall = "write", path) => require("./errors").systemError(errno, syscall, path);
/** Less than this is kept until the end of the turn. */
const CHUNK = 4096;

const unflushed = new Set();
$prelude.hooks.deferred = () => {
  $flushFileSinks = undefined;
  for (const writer of unflushed) (unflushed.delete(writer), writer.flushAtEndOfTurn());
};
function flushFiles() {
  $flushFileSinks = undefined;
  for (const writer of unflushed) writer.flushEarly();
}

/** Each would take a system call. The first has been begun. */
function joinSmall(queue) {
  if (queue.length > 32 && queue.at(-32).length < 256 && queue.slice(-32).every(bytes => bytes.length < CHUNK))
    queue.push(Buffer.concat(queue.splice(-32)));
}

class Writer {
  #fd = -1;
  #kind;
  #guard;
  #watch;
  /** It keeps nothing for later. */
  #isPrompt;
  /** What the descriptor has refused, from an offset in the first. The buffer comes after that. */
  #queue = [];
  #offset = 0;
  /** The number of bytes that streamKeep has. */
  #buffered = 0;
  #willFlush = false;
  /** It takes no more, but may still have something to write. */
  #isDone = false;
  /** The promise for the queue, and its value. */
  #pending;
  #accepted = 0;
  /** By the last call of #drain, and what Bun has counted in all. */
  #sent = 0;
  #total = 0;
  /** By flushEarly. The next call of #drain in this turn counts it as its own. */
  #sentEarly = 0;
  /** Gets the error of a write that nobody was waiting for. */
  onError;
  /** Without that, the next flush, end or close throws it, unless the reader has just left. */
  #lateErrno = 0;

  open(fd, kind, isPrompt) {
    // One that has ended stays so.
    if (this.#guard && this.#fd < 0) return ($sys.closeDescriptor(fd), this);
    // Nor can it go from one that it may have to wait for to another.
    if (this.#fd >= 0 && this.#kind !== FILE && kind !== FILE)
      throw ($sys.closeDescriptor(fd), failure(ENOENT, "epoll_ctl"));
    const kept = this.#buffered && Buffer.allocUnsafe(this.#buffered);
    if (kept) $sys.streamTakeKept(this.#fd, kept);
    this.#close();
    this.#fd = fd;
    this.#kind = kind;
    this.#guard = guardOf(fd);
    $optional("./module-graphs")?.own(this, writer => writer.#close());
    this.#isPrompt = isPrompt || kind === TERMINAL;
    if (kept) this.#keep(kept);
    return this;
  }
  #close() {
    if (this.#fd < 0) return;
    $optional("./module-graphs")?.disown(this);
    this.#watch = void this.#watch?.want(0);
    if (this.#buffered) $sys.streamTakeKept(this.#fd, new Uint8Array((this.#buffered = 0)));
    $sys.closeDescriptor(this.#fd);
    this.#fd = -1;
    if (this.#willFlush) ((this.#willFlush = false), unflushed.delete(this));
    unguard(this.#guard);
  }
  /** Returns 0 once all of it is written, or else an errno. */
  #send(bytes) {
    for (let count; this.#offset < bytes.length; this.#offset += count, this.#sent += count)
      if ((count = $sys.writeStream(this.#fd, this.#kind, bytes, this.#offset)) < 0)
        return count === ENOTCONN ? EPIPE : count;
    return (this.#offset = 0);
  }
  /** The same for all that it has, and then for these bytes. */
  #drain(bytes, isOurs) {
    const queue = this.#queue;
    let errno = (this.#sent = 0);
    while (queue.length && !(errno = this.#send(queue[0]))) queue.shift();
    if (this.#buffered) {
      const [size, more] = [this.#buffered, bytes?.length < CHUNK ? bytes.length : 0];
      const kept = Buffer.allocUnsafe(size + more);
      $sys.streamTakeKept(this.#fd, kept);
      this.#buffered = 0;
      if (more) kept.set(bytes, size);
      if ((errno ||= this.#send(kept)) === EAGAIN) queue.push(kept);
      // A write that fails only loses its own bytes.
      else if (errno && bytes && !this.#sent) this.#keep(kept.subarray(0, size));
      else if (errno && bytes && !queue.length && this.#offset < size) this.#keep(kept.subarray(this.#offset, size));
      if (more) bytes = undefined;
    }
    if (bytes && (errno ||= this.#send(bytes))) (queue.push(isOurs ? bytes : Buffer.from(bytes)), joinSmall(queue));
    if (errno === EAGAIN) this.#watch ??= new Watch(this.#fd, () => this.#goOn());
    errno = this.#watch?.hold(true).want(errno === EAGAIN ? WRITABLE : 0) || errno;
    if (errno && errno !== EAGAIN) queue.length = this.#offset = 0;
    this.#sent += this.#sentEarly;
    this.#sentEarly = 0;
    return errno;
  }
  #wait(accepted) {
    this.#accepted += accepted;
    return (this.#pending ??= Promise.withResolvers()).promise;
  }
  /** Returns the promise, if there was one. */
  #settle(errno, isLater) {
    if (!this.#pending) return;
    const { promise, resolve, reject } = this.#pending;
    const [settle, value] = errno ? [reject, failure(errno)] : [resolve, this.#accepted];
    [this.#pending, this.#accepted] = [undefined, 0];
    return (isLater ? $prelude.soon(settle, value) : settle(value), promise);
  }
  #goOn() {
    const errno = this.#drain();
    if (this.#pending) this.#total += this.#sent;
    if (errno === EAGAIN) return;
    if (!this.#settle(errno) && errno) {
      this.#isDone = true;
      if (this.onError) this.onError(failure(errno));
      else if (errno !== EPIPE && errno !== ECONNRESET) this.#lateErrno = errno;
    }
    if (errno || this.#isDone) this.#close();
  }
  #throwLate() {
    const errno = this.#lateErrno;
    if (errno) throw ((this.#lateErrno = 0), failure(errno));
  }
  #keep(data) {
    const size = $sys.streamKeep(this.#fd, this.#kind, data, CHUNK, !this.#willFlush);
    this.#buffered += size;
    if (size && !this.#willFlush) this.#flushLater();
    $flushFileSinks = flushFiles;
    return size;
  }
  #flushLater() {
    this.#willFlush = true;
    unflushed.add(this);
    $prelude.askForDeferred();
  }

  /** It keeps what it cannot write, so that the error comes when it would have. */
  flushEarly() {
    if (!this.#buffered || this.#kind !== FILE || this.#queue.length) return;
    const kept = Buffer.allocUnsafe(this.#buffered);
    $sys.streamTakeKept(this.#fd, kept);
    const count = this.#send(kept) ? this.#offset : kept.length;
    this.#buffered = this.#offset = 0;
    this.#sentEarly += count;
    if (count < kept.length) this.#keep(kept.subarray(count));
  }
  flushAtEndOfTurn() {
    this.#willFlush = false;
    this.#sentEarly = 0;
    if (this.#buffered) this.#goOn();
  }

  /** Takes a string or a static Uint8Array. */
  write(data) {
    if (!data.length) return 0;
    if (this.#isDone || this.#fd < 0) return true;
    const isText = typeof data === "string";
    const size = !this.#isPrompt && !this.#pending && data.length < CHUNK && this.#keep(data);
    if (size) return ((this.#total += size), size);
    if (isText && $isHugeText(data)) return writeInPieces(this, data);
    const bytes = isText ? Buffer.from(data) : data;
    const errno = this.#drain(bytes, isText);
    this.#total += this.#sent;
    if (errno === EAGAIN) return this.#wait(bytes.length);
    if (errno) return this.#settle(errno, true) ?? Promise.reject(failure(errno));
    return (this.#settle(0), bytes.length);
  }
  flush() {
    if (this.#pending || this.#isDone) return this.#pending?.promise ?? this.#throwLate();
    if (this.#fd < 0) return true;
    const errno = this.#drain();
    this.#total += this.#sent;
    if (errno && errno !== EAGAIN) throw failure(errno);
    return errno ? this.#wait(this.#sent) : this.#sent;
  }
  end() {
    if (this.#isDone) return this.#pending?.promise ?? (this.#throwLate(), this.#total);
    if (this.#fd < 0) return 0;
    const errno = this.#drain();
    this.#isDone = !!errno;
    if (errno === EAGAIN) return ((this.#total += this.#sent), this.#wait(this.#pending ? 0 : this.#sent));
    const promise = (this.#close(), this.#settle(errno, true));
    if (errno && !promise) throw failure(errno);
    return promise ?? this.#sent;
  }
  /** As end, for a caller that gets no promise. */
  close() {
    const before = this.#pending;
    if ((this.end(), !before)) this.#pending?.promise.catch(() => {});
  }
  restart() {
    this.#isDone = false;
    // It may have another descriptor by now.
    if (this.#pending) this.#goOn();
  }
  hold(isHeld) {
    this.#watch?.hold(isHeld);
  }
  /** Its child has exited. Returns whether that settles a promise. */
  abandon() {
    const errno = this.#fd < 0 ? 0 : this.#drain();
    [this.#isDone, this.#queue] = [true, []];
    return (this.#close(), !!this.#settle(errno === EAGAIN ? EPIPE : errno));
  }
}

/** O_WRONLY, O_CREAT, O_NONBLOCK and O_CLOEXEC. */
const FOR_WRITING = 0o2004101;
function descriptorFor(file, flags, mode) {
  if (typeof file === "number") {
    const fd = $sys.duplicateStream(file);
    if ($prelude.mayOpenAgain(fd)) return descriptorFor(file, flags, mode);
    if (fd < 0) throw require("./errors").systemError(fd, "fcntl", "", "", file);
    return fd;
  }
  const reply = $sys.fileCall("open", file, "", FOR_WRITING | flags, mode);
  const errno = reply.pop();
  if ($prelude.mayOpenAgain(errno)) return descriptorFor(file, flags, mode);
  if (errno) throw failure(errno, "open", reply[1]);
  return reply[0];
}
/** To a path or a descriptor. */
function writerOf(file, flags = 0, mode = 0o664, writer = new Writer()) {
  const fd = descriptorFor(file, flags, mode);
  const kind = $sys.streamKind(fd);
  if (kind !== FILE) $sys.setStreamBlocking(fd, kind === TERMINAL);
  return writer.open(fd, kind, false);
}

/** What the options of start() name, if anything. */
function fileIn(options) {
  const { path, fd } = $isObject(options) ? $optionsIn(options) : { __proto__: null };
  if (typeof path === "string" || path instanceof String) return `${path}`;
  if (path !== undefined) throw failure(EINVAL);
  if (fd !== undefined && !(typeof fd === "number" && (fd & 0x7fffffff) === fd)) throw failure(EBADF);
  return fd;
}

/** A sink for drain.js. It resolves with the number of bytes. */
class StreamSink {
  name = "FileSink";
  blocked;
  #writer;
  #resolve;
  #reject;
  #link;
  #count = 0;
  /** The stream has got it, so one of the stream's own goes first. */
  #flushError;
  /** While the stream starts. What its pull() goes on to throw comes before them. */
  #firstFailures;
  constructor(writer, resolve, reject) {
    [this.#writer, this.#resolve, this.#reject] = [writer, resolve, reject];
    writer.onError = this.#abort;
  }
  take(source) {
    const failures = (this.#firstFailures = []);
    this.#link = require("./readable").drain(source, this);
    this.#firstFailures = undefined;
    if (failures.length) this.fail(failures[0]);
  }
  #abort = error => (this.#link?.abort(error), this.fail(error));
  write(chunk) {
    this.#count += typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
    const result = this.#writer.write(chunk);
    if (typeof result === "object" && result !== this.blocked)
      (this.blocked = result).then(() => this.blocked === result && (this.blocked = undefined), this.#abort);
    return result;
  }
  flush() {
    try {
      return this.#writer.flush();
    } catch (error) {
      throw (this.#flushError = error);
    }
  }
  pullFailed(error) {
    this.#reject(error);
  }
  async end() {
    try {
      const rest = this.#writer.end();
      if (this.blocked || typeof rest === "object") await Promise.all([this.blocked, rest]);
      this.#flushError ? this.#reject(this.#flushError) : this.#resolve(this.#count);
    } catch (error) {
      this.#reject(error);
    }
  }
  fail(error) {
    if (this.#firstFailures) return void this.#firstFailures.push(error);
    (this.#reject(error), this.end());
  }
}

/** Lets a sink of the engine's throw. It must not get anything that it would take. */
function refuse(key, receiver, args) {
  const real = $inEngine("Bun.file")("/dev/null").writer();
  return (real.end(), $prelude.engine("call", real[key], isSink(receiver) ? real : receiver, ...args));
}
function unusualChunk(sink, args) {
  const chunk = require("node:util/types").isStringObject(args[0]) ? `${args[0]}` : $readableBytes(args[0]);
  return chunk ?? refuse("write", sink, args);
}

const bytesIn = x => ($prelude.tellsItsLength(x) ? x : require("./interfaces").bytesIn(x));
function writeInPieces(writer, data) {
  let result;
  for (const piece of require("./interfaces").piecesOf(data)) {
    result = writer.write(piece);
    if (typeof result === "object" && $prelude.stateOfPromise(result)[0]) break;
  }
  return typeof result !== "number" ? result : typeof data === "string" ? Buffer.byteLength(data) : data.length;
}

const NO_DESCRIPTOR = -(2 ** 31);
let isSink, writerIn;
class FileSink {
  #writer;
  #fd;
  #isClosed = false;
  #holds = 1;
  constructor(writer, fd = NO_DESCRIPTOR) {
    this.#writer = writer;
    this.#fd = fd;
  }
  static {
    isSink = o => typeof o === "object" && o !== null && #writer in o;
    writerIn = sink => sink.#writer;
  }
  #open() {
    if (!this.#isClosed) return this.#writer;
    throw new Error(
      'This FileSink has already been closed. A "direct" ReadableStream terminates its underlying socket once `async pull()` returns.',
    );
  }
  close() {
    if (!isSink(this)) return refuse("close", this, []);
    if (!this.#isClosed) ((this.#isClosed = true), this.#writer.close());
  }
  flush(wait) {
    return isSink(this) ? this.#open().flush() : refuse("flush", this, []);
  }
  end() {
    return isSink(this) ? this.#open().end() : refuse("end", this, []);
  }
  start(options) {
    if (!isSink(this)) return refuse("start", this, []);
    const [file, writer] = [fileIn(options), this.#open()];
    if (file !== undefined) writerOf(file, 0, undefined, writer);
    writer.restart();
  }
  write(data) {
    if (!isSink(this)) return refuse("write", this, []);
    const chunk = typeof data === "string" ? data : bytesIn(data);
    if (chunk !== undefined) return this.#open().write(chunk);
    const huge = $hugeBytes(data);
    if (huge) return writeInPieces(this.#open(), huge);
    const other = unusualChunk(this, arguments.length ? [data] : []);
    return this.#open().write(other);
  }
  ref() {
    if (isSink(this) && !this.#isClosed && ++this.#holds === 1) this.#writer.hold(true);
  }
  unref() {
    if (isSink(this) && !this.#isClosed && !(this.#holds &&= this.#holds - 1)) this.#writer.hold(false);
  }
  _getFd() {
    if (isSink(this) && !this.#isClosed) return this.#fd;
  }
}
const { prototype } = FileSink;
/** What a program finds in the place of the class. */
const constructor = function FileSink() {
  const message = new.target ? "Illegal constructor" : "FileSink constructor cannot be invoked without 'new'";
  throw require("./errors").codedError(TypeError, "ERR_ILLEGAL_CONSTRUCTOR", message);
};
constructor.prototype = prototype;
delete prototype.constructor;
for (const key of Object.getOwnPropertyNames(prototype))
  Object.defineProperty(prototype, key, { __proto__: null, writable: false, enumerable: true, configurable: false });
Object.defineProperties(prototype, {
  sinkId: { __proto__: null, value: 2, configurable: true },
  constructor: { __proto__: null, value: constructor, writable: true, configurable: true },
  [Symbol.toStringTag]: { __proto__: null, value: "FileSink", configurable: true },
});

/** For process.stdout and the like. A tty.WriteStream only writes at once if it does have a terminal. */
function sinkOf(original, isOfTTY) {
  if (isOfTTY) return new FileSink(writerOf(original));
  const fd = descriptorFor(original);
  return ($sys.setStreamBlocking(fd, true), new FileSink(new Writer().open(fd, $sys.streamKind(fd), true)));
}
const sinkToChild = (fd, kind) => new FileSink(new Writer().open(fd, kind, false), fd);
const abandon = sink => writerIn(sink).abandon();

module.exports = { FileSink, StreamSink, abandon, fileIn, sinkOf, sinkToChild, writerOf };
