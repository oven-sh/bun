// The body of a request of fetch, as src/runtime/webcore/fetch.rs and fetch/FetchRequestBodySink.rs.

const { nothing, codedError, codedTypeError, encodeText, joinBytes } = require("./interfaces");
const { BLOB, STREAM, FAILED } = require("./body");

/** A larger file is read while it is sent. */
const MAX_READ_AT_ONCE = 2 ** 20;
const [FIFO, SOCKET, EAGAIN] = [1, 12, -11];

/** Calls a function that may throw the error of a system call. */
function withTypeErrors(f, facts) {
  try {
    return f();
  } catch (error) {
    throw error?.syscall ? Object.assign(new TypeError(error.message), error, facts) : error;
  }
}

/** What is to be sent. It has one of "content", "source" and "file". */
class Load {
  type = "";
  /** A text or bytes. */
  content;
  source;
  /** A Part with a known size. */
  file;
  /** What has been declared of the last two. */
  size;
  /** Empty after an upgrade. */
  framing = "chunked";
  /** Takes the fields that say how a stream is framed. */
  frameBy(fields, upgrades) {
    const [length, codings] = [fields.get("content-length"), fields.get("transfer-encoding")];
    if (upgrades) return void ([this.framing, this.size] = ["", /^\d+$/.test(length) ? +length : undefined]);
    const invalid = (name, value) =>
      codedTypeError("ERR_HTTP_INVALID_HEADER_VALUE", `Invalid value "${value}" for header "${name}"`);
    if (length !== undefined && !(/^\d+$/.test(length) && length < 2 ** 64)) throw invalid("Content-Length", length);
    if (codings === undefined) return void (this.size = length && +length);
    if (!/^[ \t,]*((identity|(x-)?gzip|deflate|br|zstd)[ \t]*,[ \t,]*)*chunked[ \t,]*$/i.test(codings))
      throw invalid("Transfer-Encoding", codings);
    this.framing = codings;
  }
  /** Returns the Sink, which has yet to be started. */
  sinkTo(socket, onEnd, onError) {
    return new Sink(this, socket, onEnd, onError);
  }
  /** The state of a stream with all of it. */
  takeSource() {
    const { source } = this;
    if (!source) return this.file?.source();
    return ((this.source = undefined), (source.isHeld = false), source);
  }
  /** If nothing has been sent. */
  cancel(reason) {
    if (this.source) this.takeSource().cancel(reason).catch(nothing);
  }
  #takeContent(given) {
    const content = typeof given === "string" && $isHugeText(given) ? encodeText(given) : given;
    if (!$prelude.isHost(content)) return void (this.content = content);
    [this.file, this.size] = [require("./contents").partOfBytes(content), content.length];
  }
  #takeFile(part, compresses) {
    const { range } = part;
    const [size, kind] = [range.sizeOnDisk(), range.store.status()?.kind];
    const fd = range.store.target;
    if (kind === undefined && typeof fd === "number")
      throw Object.assign(new TypeError("EBADF: bad file descriptor, fcntl"), {
        code: "EBADF",
        fd,
        syscall: "fcntl",
        errno: -9,
      });
    if (!compresses && !range.isSlice && (kind === FIFO || kind === SOCKET)) this.source = part.source();
    else if (compresses || !(size > MAX_READ_AT_ONCE))
      this.#takeContent(withTypeErrors(() => range.readNow(), typeof fd === "number" && { fd }));
    else {
      const { path } = range.store;
      if (path) $sys.closeDescriptor(withTypeErrors(() => require("./files").binding.openSync(path)));
      range.narrow(0, (this.size = size), true);
      this.file = part;
    }
  }
  constructor(body, compresses) {
    body.lift(false);
    const { kind, content } = body;
    if (kind === STREAM || kind === FAILED) return void (this.source = body.source());
    body.take();
    if (kind !== BLOB) return void this.#takeContent(content);
    if (content.hasOwnType) this.type = content.type;
    content.range ? this.#takeFile(content, compresses) : this.#takeContent(content.bytes);
  }
}
function loadOf(body, method, compresses) {
  const load = new Load(body, compresses);
  if (
    (method === "GET" || method === "HEAD" || method === "TRACE") &&
    (load.source || load.file || load.content?.length)
  )
    throw codedTypeError("ERR_INVALID_ARG_VALUE", "fetch() request with GET/HEAD method cannot have body.");
  if (load.source) load.source.isHeld = true;
  return load;
}

/** A server may read as fast as this writes. After so many writes, other events get a turn. */
const WRITES_PER_TURN = 64;
const closerOf = fd => () => $sys.closeDescriptor(fd);
/** See drain.js. */
class Sink {
  name = "FetchRequestBodySink";
  blocked;
  #unblock;
  #isFull = false;
  #writes = 0;
  #load;
  #socket;
  #written = 0;
  #flow;
  /** A descriptor, in place of that. */
  #file;
  /** Closes it if a response that comes early is dropped. */
  #guard;
  #onEnd;
  #onError;
  /** In a list, once it has been aborted. */
  #reason;
  constructor(load, socket, onEnd, onError) {
    [this.#load, this.#socket, this.#onEnd, this.#onError] = [load, socket, onEnd, onError];
  }
  begin() {
    const path = this.#socket.channel.isReady && this.#load.framing && this.#load.file?.range?.store.path;
    if (!path) return this.#drain(this.#load.takeSource());
    this.#file = withTypeErrors(() => require("./files").binding.openSync(path));
    this.#guard = $prelude.whenUnused(closerOf(this.#file));
    this.#sendFile();
  }
  #drain(source) {
    this.#flow = require("./readable").drain(source, this);
    if (this.#reason) this.#flow.abort(this.#reason[0]);
  }
  /** The kernel copies it, a piece in each turn. */
  #sendFile() {
    if (this.#file === undefined) return;
    const [socket, { file, size }] = [this.#socket, this.#load];
    const [at, left] = [file.range.describe().from + this.#written, size - this.#written];
    if (!left) return (this.#closeFile(), this.end());
    if (!socket.channel.isReady) return;
    const count = $sys.socketSendFile(socket.channel.fd, this.#file, at, Math.min(left, MAX_READ_AT_ONCE));
    if (count > 0) this.#written += count;
    // The socket only waits for room while it has something to send.
    else if (!this.#copyPiece(at, count === EAGAIN ? 1 : Math.min(left, 2 ** 16))) return;
    $prelude.soon(() => this.#sendFile());
  }
  /** This also finds out what is wrong. Returns whether more can follow at once. */
  #copyPiece(at, most) {
    const bytes = Buffer.alloc(most);
    let count;
    try {
      count = require("./files").binding.readSync(this.#file, bytes, 0, most, at);
    } catch (error) {
      return this.fail(error);
    }
    this.#written += count;
    return count ? this.#socket.write(count < most ? bytes.subarray(0, count) : bytes) : this.#mismatch();
  }
  #closeFile() {
    if (this.#file !== undefined) this.#file = this.#guard.release = void this.#guard.release();
  }
  #mismatch() {
    const { file, size } = this.#load;
    const text = `Request body of ${this.#written} bytes does not match the Content-Length of ${size}`;
    this.#onError(
      codedError(
        Error,
        "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
        file ? "The file became shorter while it was being uploaded" : text,
      ),
    );
  }
  write(chunk) {
    const count = typeof chunk === "string" ? Buffer.byteLength(chunk) : chunk.length;
    if (!count || this.#reason) return 0;
    const { size, framing } = this.#load;
    if (framing && (this.#written += count) > size) return (this.#mismatch(), 0);
    const hasRoom = this.#socket.write(
      joinBytes(framing && size === undefined ? [`${count.toString(16)}\r\n`, chunk, "\r\n"] : [chunk]),
    );
    this.#isFull = !hasRoom;
    if (this.blocked || (hasRoom && ++this.#writes % WRITES_PER_TURN)) return count;
    ({ promise: this.blocked, resolve: this.#unblock } = Promise.withResolvers());
    if (hasRoom) $prelude.soon(() => this.#isFull || this.resume());
    return count;
  }
  resultOfWrite(count) {
    return count && (this.blocked?.then(() => count) ?? Promise.resolve(count));
  }
  flush(waits) {
    return (waits && this.blocked) || 0;
  }
  end() {
    if (this.#reason) return;
    const { size, framing } = this.#load;
    if (!framing) return (this.#socket.end(), this.#onEnd(!this.blocked));
    if (this.#written < size) return this.#mismatch();
    this.#onEnd(size === undefined ? this.#socket.write(joinBytes(["0\r\n\r\n"])) : !this.blocked);
  }
  fail(error) {
    if (!this.#reason)
      this.#onError(error ?? new (require("./signals").DOMException)("The operation was aborted.", "AbortError"));
  }
  /** The socket has room again. */
  resume() {
    this.#unblock?.(0);
    this.blocked = this.#unblock = undefined;
    this.#sendFile();
  }
  abort(reason) {
    this.#reason = [reason];
    (this.#flow?.abort(reason), this.#closeFile(), this.resume());
  }
}

module.exports = { withTypeErrors, loadOf };
