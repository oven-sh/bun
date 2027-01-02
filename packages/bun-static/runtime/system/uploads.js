// The body of a request of fetch, as src/runtime/webcore/fetch.rs and fetch/FetchRequestBodySink.rs.

const { nothing, codedError, codedTypeError, encodeText, joinBytes } = require("./interfaces");
const { BLOB, STREAM, FAILED } = require("./body");

/** A larger file is read while it is sent. */
const MAX_READ_AT_ONCE = 2 ** 20;
/** From this size of its file on, the position of a descriptor does not matter to plain HTTP. */
const MIN_SENDFILE = 2 ** 15;
const [FIFO, SOCKET, EAGAIN] = [1, 12, -11];

/** Calls a function that may throw the error of a system call. */
function withTypeErrors(f, facts) {
  try {
    return f();
  } catch (error) {
    throw error?.syscall ? Object.assign(new TypeError(error.message), error, facts) : error;
  }
}

function openAgain(target) {
  if (typeof target !== "number") return require("./files").binding.openSync(target);
  const fd = $sys.fileDuplicate(target);
  if ($prelude.mayOpenAgain(fd)) return openAgain(target);
  if (fd < 0) throw Object.assign(require("./errors").systemError(fd, "fcntl"), { fd: target });
  return fd;
}
/** How many files are open for requests, and how many descriptors the process may have. */
let [openFiles, limit] = [0, 0];
const closerOf = fd => () => (openFiles--, $sys.closeDescriptor(fd));
function hasTooManyFiles() {
  if (openFiles <= 8) return false;
  try {
    limit ||= +/open files +\d+ +(\d+)/.exec(require("./files").binding.readFileSync("/proc/self/limits"))[1];
  } catch {}
  return 8 * openFiles > (limit || 1024);
}
function identityOf(fd) {
  const { dev, ino, birthtimeMs } = require("./files").binding.fstatSync(fd);
  return [dev, ino, birthtimeMs].join();
}

/** What is to be sent. It has one of "content", "source" and "file". */
class Load {
  type = "";
  /** A text or bytes. */
  content;
  source;
  /** Whether that may be a download, which keeps Bun alive while it waits for room. */
  isRelayed = false;
  /** A Part with a known size. */
  file;
  /** What has been declared of the last two. */
  size;
  /** Closes the file if a response that comes early is dropped. */
  #guard;
  /** The "target" and "identity" of a file that is not kept open while it waits, and the "cwd" of a relative path. */
  origin;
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
  #open(target) {
    const own = withTypeErrors(() => openAgain(target));
    $sys.noteCollectible(own);
    (openFiles++, (this.#guard = $prelude.whenUnused(closerOf(own))));
    this.file.range.store = new (require("./bunfile").Store)(own);
    return own;
  }
  reopen() {
    if (!this.origin || this.#guard) return;
    const { target, cwd, identity } = this.origin;
    if (identityOf(this.#open(cwd && cwd !== $prelude.directory() ? `${cwd}/${target}` : target)) !== identity)
      throw codedTypeError("ESTALE", "The file was replaced before it was uploaded");
  }
  close() {
    if (this.#guard) this.#guard = this.#guard.release = void this.#guard.release();
  }
  #takeContent(given) {
    const content = typeof given === "string" && $isHugeText(given) ? encodeText(given) : given;
    if (!$prelude.isHost(content)) return void (this.content = content);
    [this.file, this.size] = [require("./contents").partOfBytes(content), content.length];
  }
  #takeFile(part, compresses, isPlain) {
    const { range } = part;
    const [size, { kind, size: total } = {}] = [range.sizeOnDisk(), range.store.status()];
    const fd = range.store.target;
    if (kind === undefined && typeof fd === "number")
      throw Object.assign(new TypeError("EBADF: bad file descriptor, fcntl"), {
        code: "EBADF",
        fd,
        syscall: "fcntl",
        errno: -9,
      });
    const most = isPlain && typeof fd === "number" && total >= MIN_SENDFILE ? 0 : MAX_READ_AT_ONCE;
    const usesPosition = !isPlain && typeof fd === "number" && !range.isSlice && size > most;
    const from = usesPosition ? Math.max($sys.fileSkip(fd, 0), 0) : 0;
    if (!compresses && !range.isSlice && (kind === FIFO || kind === SOCKET)) this.source = part.source();
    else if (compresses || !(size - from > most))
      this.#takeContent(withTypeErrors(() => range.readNow(), typeof fd === "number" && { fd }));
    else {
      this.file = part;
      // By the time that it is sent, the path or the number may be that of another file.
      const own = this.#open(fd);
      range.narrow(from, (this.size = Math.max((range.sizeOnDisk() ?? size) - from, 0)), true);
      if (usesPosition) $sys.fileSkip(own, this.size);
      // Only for plain HTTP does Bun take a descriptor for each request.
      if (isPlain || !hasTooManyFiles()) return;
      const cwd = typeof fd === "string" && fd[0] !== "/" && $prelude.directory();
      ((this.origin = { target: fd, cwd, identity: identityOf(own) }), this.close());
    }
  }
  constructor(body, compresses, isPlain, isRefused) {
    body.lift(false);
    const { kind, content } = body;
    this.isRelayed = body.isForeign && body.mayBeNative;
    if (kind === STREAM || kind === FAILED) return void (this.source = body.source());
    body.take();
    if (kind !== BLOB) return void this.#takeContent(content);
    if (content.hasOwnType) this.type = content.type;
    const { range } = content;
    // The descriptor keeps its position for the next attempt.
    if (isRefused && range?.size && typeof range.store.target === "number") return void (this.file = content);
    range ? this.#takeFile(content, compresses, isPlain) : this.#takeContent(content.bytes);
  }
}
function loadOf(body, method, compresses, isPlain, signal) {
  const takesNone = method === "GET" || method === "HEAD" || method === "TRACE";
  const load = new Load(body, compresses, isPlain, takesNone || !!signal?.aborted);
  if (takesNone && (load.source || load.file || load.content?.length)) {
    load.close();
    throw codedTypeError("ERR_INVALID_ARG_VALUE", "fetch() request with GET/HEAD method cannot have body.");
  }
  if (load.source) load.source.isHeld = true;
  return load;
}

/** A server may read as fast as this writes. After so many writes, other events get a turn. */
const WRITES_PER_TURN = 64;
/** Or after so many milliseconds, as when they come from a file on a slow disk. Bun has a turn after each. */
const TIME_PER_TURN = 2;
/** See drain.js. */
class Sink {
  name = "FetchRequestBodySink";
  blocked;
  #unblock;
  isFull = false;
  onFull;
  beforeEnd;
  wroteAt = 0;
  #writes = 0;
  #resumedAt = $prelude.clock(1);
  #load;
  #socket;
  #written = 0;
  #flow;
  /** The descriptor of the load, in place of that. */
  #file;
  #onEnd;
  #onError;
  /** In a list, once it has been aborted. */
  #reason;
  constructor(load, socket, onEnd, onError) {
    [this.#load, this.#socket, this.#onEnd, this.#onError] = [load, socket, onEnd, onError];
  }
  /** "isBlocked" says that there may be no turn of the event loop for long, which a stream would need. */
  begin(isBlocked) {
    this.#load.reopen();
    const range = (isBlocked || this.#socket.channel.isReady) && this.#load.framing && this.#load.file?.range;
    if (!range) return this.#drain(this.#load.takeSource());
    this.#file = range.store.target;
    this.sendFile();
  }
  #drain(source) {
    this.#flow = require("./readable").drain(source, this);
    // The stream has a descriptor of its own by now.
    if (this.#load.origin) this.#load.close();
    if (this.#reason) this.#flow.abort(this.#reason[0]);
  }
  /** A piece in each turn, which the kernel copies unless there is TLS. Returns whether more can follow at once. */
  sendFile() {
    if (this.#file === undefined) return;
    const [socket, { file, size }] = [this.#socket, this.#load];
    const [at, left] = [file.range.describe().from + this.#written, size - this.#written];
    if (!left) return ((this.#file = undefined), this.end());
    const { unsent, isReady, fd } = socket.channel;
    if (unsent) return;
    socket.onProgress();
    const count = isReady ? $sys.socketSendFile(fd, this.#file, at, Math.min(left, MAX_READ_AT_ONCE)) : 0;
    if (count > 0) this.#written += count;
    // The socket only waits for room while it has something to send.
    else if (!this.#copyPiece(at, count === EAGAIN ? 1 : Math.min(left, 2 ** 16))) return;
    return ($prelude.soon(() => this.sendFile()), true);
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
    this.wroteAt = $prelude.clock(1);
    if (hasRoom || !this.isFull) this.#socket.sentAt = this.wroteAt;
    if ((this.isFull = !hasRoom)) this.onFull();
    const hasTime = this.wroteAt < this.#resumedAt + TIME_PER_TURN;
    if (this.blocked || (hasRoom && hasTime && ++this.#writes % WRITES_PER_TURN)) return count;
    ({ promise: this.blocked, resolve: this.#unblock } = Promise.withResolvers());
    if (!hasRoom) return count;
    const resume = () => this.isFull || this.resume();
    // Several tasks in a row may come before a timeout.
    hasTime ? $prelude.soon(resume) : setImmediate(resume);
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
    this.beforeEnd(this.#written);
    // An exchange that dozes does not restart its timeout at the end.
    if (!this.isFull) this.#socket.onProgress();
    this.#onEnd(size === undefined ? this.#socket.write(joinBytes(["0\r\n\r\n"])) : !this.blocked);
  }
  fail(error) {
    if (!this.#reason)
      this.#onError(error ?? new (require("./signals").DOMException)("The operation was aborted.", "AbortError"));
  }
  /** The socket has room again. */
  resume() {
    this.isFull = false;
    this.#resumedAt = $prelude.clock(1);
    this.#unblock?.(0);
    this.blocked = this.#unblock = undefined;
    this.sendFile();
  }
  abort(reason) {
    this.#reason = [reason];
    (this.#flow?.abort(reason), (this.#file = undefined), this.resume());
  }
}

module.exports = { withTypeErrors, loadOf };
