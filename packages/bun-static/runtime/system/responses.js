// The handle that a request and its response share. It follows NodeHTTPResponse.rs, NodeHTTP.cpp and HttpResponse.h of bun-uws.

const { copiesOf, withOrigin } = require("./copies");

const [CLOSED, COMPLETED, ENDED, IN_LISTENER, CURRENT, PENDING, HOLDS, THREW] = [1, 2, 4, 8, 16, 32, 64, 256];
const DONE = CLOSED | COMPLETED | ENDED;
/** The program has asked for the headers of the request. */
const FIELDS_READ = 512;
const [NO_BODY, BODY_PENDING, BODY_DONE, BODY_ABORTED] = [0, 2, 4, 8];
const [PLAIN, READ_PARSED] = [0, 3];
/** The AUTO_HEADER bits of the module, and the framing above them. */
const [DATE, KEEP_ALIVE, CLOSE, TIMEOUT, ENCODING] = [1, 2, 4, 8, 16];
const [UNDECIDED, CHUNKED, UNTIL_CLOSE, NOTHING, COUNTED] = [0, 1, 2, 3, 4];
/** A chunk of up to this many bytes is kept as a string in Latin-1. */
const MAX_SHORT = 16 * 1024;
const STATUS_TEXTS = { ...$data.statusTexts, 101: "Switching protocols", 306: "Switch Proxy", 509: "" };

/** As native code calls back. Returns false if that has thrown. */
function guarded(context, f, a, b, c) {
  const outer = $sys.context();
  try {
    return ($sys.setContext(context), f(a, b, c), true);
  } catch (error) {
    return ($prelude.report(error), false);
  } finally {
    $sys.setContext(outer);
  }
}
const inContext = f => f && { f, context: $sys.context() };
const codedError = (code, message, Class = Error) => Object.assign(new Class(message), { code });
/** The low byte of another character may be a line feed. */
const narrowed = text => (/[^\0-\xff]/.test(text) ? text.replace(/[^\0-\xff]/g, "?") : text);

const [Time, { toUTCString }] = [Date, Date.prototype];
let [dateSecond, dateLine] = [0, ""];
function currentDateLine() {
  const second = Math.floor($prelude.clock(0) / 1000);
  if (second !== dateSecond)
    [dateSecond, dateLine] = [second, `Date: ${toUTCString.call(new Time(second * 1000))}\r\n`];
  return dateLine;
}

// Most responses begin and end as the one before.
let [lastCode, lastMessage, lastStatusLine] = [];
function statusLine(code, message) {
  if (code === lastCode && message === lastMessage) return lastStatusLine;
  if (/[\0-\b\n-\x1f\x7f]/.test(message))
    throw codedError("ERR_INVALID_CHAR", "Invalid character in statusMessage", TypeError);
  [lastCode, lastMessage] = [code, message];
  return (lastStatusLine = `HTTP/1.1 ${code} ${message || STATUS_TEXTS[code] || "HM"}\r\n`);
}
let [lastBits, lastSeconds, lastDate, lastLines] = [];
function automaticLines(bits, seconds) {
  let lines = bits & DATE ? currentDateLine() : "";
  if (lines === lastDate && bits === lastBits && seconds === lastSeconds) return lastLines;
  [lastDate, lastBits, lastSeconds] = [lines, bits, seconds];
  if (bits & (KEEP_ALIVE | CLOSE)) lines += bits & KEEP_ALIVE ? "Connection: keep-alive\r\n" : "Connection: close\r\n";
  if (bits & TIMEOUT) lines += `Keep-Alive: timeout=${seconds}\r\n`;
  if (bits & ENCODING) lines += "Transfer-Encoding: chunked\r\n";
  return (lastLines = lines);
}

/** A chunk that waits without a copy, because one read can bring thousands of requests for the same large body. */
class Borrowed {
  /** See attached.js. */
  place = -1;
  get views() {
    return this.chunk;
  }
  constructor(chunk, encoding) {
    [this.chunk, this.encoding] = [chunk, encoding];
    if (typeof chunk !== "string") this.length = $prelude.sizeOfView(chunk);
    else this.length = encoding === "utf8" ? Buffer.byteLength(chunk) : Buffer.from(chunk, encoding).length;
  }
}
const hasBuffer = data => data instanceof Borrowed && typeof data.chunk !== "string";
/** Bun copies from a resizable buffer and from the memory of WebAssembly. A view of the engine's may be either, and has no size here. */
const isForBorrowing = chunk =>
  (typeof chunk === "string" ? chunk.length : $prelude.sizeOfView(chunk)) > 1024 &&
  !$prelude.followWasmBytes(chunk) &&
  // Pinning would empty it, although its length has been counted.
  !$prelude.engineHasDetached($prelude.knownBufferOf(chunk));
function dataOf(chunk, encoding, borrows) {
  if (chunk == null) return "";
  if (typeof chunk !== "string" && !ArrayBuffer.isView(chunk)) {
    const { isAnyArrayBuffer, isStringObject } = require("node:util/types");
    if (isStringObject(chunk)) chunk = `${chunk}`;
    else if (isAnyArrayBuffer(chunk)) chunk = new Uint8Array(chunk);
    else throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "Buffer", "Uint8Array"], chunk);
  }
  if (typeof encoding === "object" && encoding instanceof String) encoding = `${encoding}`;
  if (!encoding || encoding === "buffer") encoding = "utf8";
  else if (!Buffer.isEncoding(encoding)) throw $ERR_UNKNOWN_ENCODING(encoding);
  const isText = typeof chunk === "string";
  if (isText && encoding === "utf8" && chunk.length <= MAX_SHORT && Buffer.byteLength(chunk) === chunk.length)
    return chunk;
  if (borrows && isForBorrowing(chunk)) return new Borrowed(chunk, encoding);
  const bytes = isText ? Buffer.from(chunk, encoding) : chunk.byteLength ? require("./contexts").ownBytes(chunk) : "";
  return bytes.length > MAX_SHORT || bytes === ""
    ? withOrigin(bytes, chunk)
    : Buffer.prototype.toString.call(bytes, "latin1");
}

/** Whether the program has ever read the headers of a request with many. From then on, joining is slower than leaving them alone. */
let hasReadManyFields = false;

const LONG_VALUE = 512;
/**
 * A text with a line for each name and value. Long values stay apart, where the collector can merge equal ones: their names
 * then end in a colon, and they follow the text in a list.
 */
function joinedFields(list) {
  const out = [""];
  for (let n = 0; n < list.length; n += 2)
    if (list[n + 1].length >= LONG_VALUE) (out.push(list[n + 1]), (list[n] += ":"), (list[n + 1] = ""));
  out[0] = (list.push(""), list.join("\n"));
  return out.length > 1 ? out : out[0];
}
const areJoined = fields => typeof fields === "string" || (fields?.length > 0 && fields[0].endsWith("\n"));
function splitFields(fields) {
  hasReadManyFields = true;
  if (typeof fields === "string") return $sys.fieldsOfLines(fields);
  const list = $sys.fieldsOfLines(fields[0]);
  for (let n = 0, next = 1; n < list.length && next < fields.length; n += 2)
    if (list[n].endsWith(":")) [list[n], list[n + 1]] = [list[n].slice(0, -1), fields[next++]];
  return list;
}

class NodeHTTPResponse {
  #connection;
  #flags;
  #isAncient;
  #isLast;
  /** The names and values of the request. If there are many, they are joined until the program asks. */
  #fields;
  #requestTrailers;
  #body;
  #ondata;
  /** What has got the last bytes of a body also gets its end. */
  #onend;
  #onwritable;
  #onabort;
  #awaitsDrain = false;
  #isAwaited = false;
  #isInFirstJobs = false;

  #hasHead = false;
  /** The head, until the body decides its last lines. */
  #head = "";
  #framing = UNDECIDED;
  #hasEncoding = false;
  #trailers = "";
  #written = 0;
  /** The output of one that waits for those before it. */
  #held;
  #heldSize = 0;

  constructor(connection, fields, hasBody, isAncient, isLast, waits) {
    [this.#connection, this.#fields, this.#isAncient, this.#isLast] = [connection, fields, isAncient, isLast];
    [this.#flags, this.#body] = [waits ? HOLDS : CURRENT, hasBody ? BODY_PENDING : NO_BODY];
  }

  // For the connection

  /** As on_node_http_request. The listener returns this in the place of a promise, and calls "settle". */
  dispatch(context, listener) {
    this.#flags |= IN_LISTENER;
    const outer = $sys.context();
    let hasThrown = false;
    try {
      ($sys.setContext(context), (this.#isAwaited = !!listener()));
    } catch (error) {
      ($prelude.report(error), (hasThrown = true));
    }
    ($sys.setContext(outer), (this.#flags &= ~IN_LISTENER));
    if (hasThrown) this.#afterThrow();
    if (!this.#isAwaited) this.#stopUnreadBody();
    this.#isInFirstJobs = true;
    $prelude.runJobs();
    if (this.#isAwaited) $prelude.reportRejections($sys.engineHasRejections());
    this.#isInFirstJobs = false;
  }
  /** Returns false if that is not worth it. */
  joinFields() {
    if (this.#flags & FIELDS_READ) return ((hasReadManyFields = true), false);
    if (hasReadManyFields && !$sys.usesFifthOfMemory()) return false;
    if (!areJoined(this.#fields)) this.#fields = joinedFields(this.#fields);
    return true;
  }
  #afterThrow() {
    if (!(this.#flags & CURRENT)) return void (this.#flags |= THREW);
    if (this.#flags & ENDED) return;
    if (!(this.flags & DONE)) {
      const framing = this.#isAncient ? "" : "Transfer-Encoding: chunked\r\n";
      if (!this.#hasHead && !this.#connection.unsent)
        this.#put(
          `HTTP/1.1 200 OK\r\n${currentDateLine()}${framing}Connection: close\r\n\r\n`,
          "",
          framing && "0\r\n\r\n",
        );
      this.#connection.finishResponse(true);
    }
    this.#complete(ENDED);
  }
  /** The response has emitted "close". That ends it, except in the jobs that follow the listener. */
  settle() {
    if ((this.#stopUnreadBody(), this.flags & (CLOSED | COMPLETED) || this.#isInFirstJobs)) return;
    queueMicrotask(() => {
      if (this.flags & (CLOSED | COMPLETED)) return;
      const wasReading = this.#body === BODY_PENDING;
      if (this.#flags & CURRENT) this.#leaveBody(BODY_DONE);
      if ((this.#flags & (CURRENT | ENDED)) === CURRENT) {
        const connection = this.#connection;
        // No other response follows one without an end. Nor would the module start one that waits, or finds the socket taken.
        const closes = this.#hasHead || wasReading || connection.hasQueue || !!connection.duplex?._httpMessage;
        const fields = `${currentDateLine()}${closes || this.#isLast ? "Connection: close\r\n" : ""}`;
        if (!this.#hasHead) this.#put(`HTTP/1.1 200 OK\r\n${fields}Content-Length: 0\r\n\r\n`, "", "");
        if (!closes) connection.pauseBody(false);
        connection.finishResponse(closes);
      }
      this.#complete(0);
    });
  }
  #complete(flags) {
    this.#flags |= flags | COMPLETED;
    [this.#awaitsDrain, this.#onabort] = [false, undefined];
    (this.#dropHeld(), this.#connection?.updateHold());
  }
  #dropHeld() {
    const held = this.#held;
    this.#held = undefined;
    if (held) for (const part of held) if (hasBuffer(part[1])) require("./attached").releaseViews(part[1]);
  }
  #stopUnreadBody() {
    if (this.#flags & ENDED && !this.#ondata) this.#leaveBody(BODY_DONE);
  }
  #leaveBody(state) {
    if (this.#body !== BODY_PENDING) return;
    this.#body = state;
    if (!this.#onend) (this.#connection?.setReader(this, false), this.#connection?.updateHold());
  }
  onBody(bytes, isLast) {
    const callback = this.#ondata;
    if (isLast) this.#onend = callback;
    if (callback) (guarded(callback.context, callback.f, bytes, false, PLAIN), $prelude.runJobs());
  }
  onBodyEnd(trailers) {
    const callback = this.#onend ?? this.#ondata;
    if (trailers?.length) this.#requestTrailers = trailers;
    if (this.#body === BODY_PENDING) this.#body = BODY_DONE;
    if (callback) guarded(callback.context, callback.f, undefined, true, PLAIN);
    this.#onend = this.#ondata = undefined;
  }
  onReadParsed() {
    const callback = !(this.#flags & CLOSED) && this.#ondata;
    if (callback) (guarded(callback.context, callback.f, undefined, false, READ_PARSED), $prelude.runJobs());
  }
  get awaitsDrain() {
    return this.#awaitsDrain;
  }
  onDrain() {
    if (!this.#awaitsDrain || this.#flags & CLOSED) return;
    const callback = this.#onwritable;
    [this.#awaitsDrain, this.#onwritable] = [false, undefined];
    if (this.#flags & ENDED) this.#complete(0);
    if (callback) (guarded(callback.context, callback.f, 0), $prelude.runJobs());
  }
  onClosed() {
    this.#flags |= CLOSED;
    this.#leaveBody(BODY_ABORTED);
  }
  /** Whatever it writes from now on would be part of another response. */
  release() {
    if (!(this.#flags & COMPLETED)) this.onClosed();
    if (this.#flags & ENDED) this.#complete(0);
    this.#flags &= ~CURRENT;
    this.#dropHeld();
    this.#connection = this.#ondata = this.#onwritable = this.#onabort = undefined;
  }

  // The request

  get hasBody() {
    return this.#body;
  }
  get ondata() {
    return this.#ondata?.f;
  }
  set ondata(f) {
    this.#ondata = this.#body === BODY_PENDING ? inContext(f) : undefined;
    this.#ondata ? this.#connection?.setReader(this, true) : this.#leaveBody(BODY_DONE);
  }
  /** The module does nothing when it is called. */
  get onabort() {
    return this.#onabort;
  }
  set onabort(f) {
    this.#onabort = f;
  }
  pause() {
    if (!(this.#flags & DONE) || this.#body === BODY_PENDING) this.#connection?.pauseBody(true);
  }
  resume() {
    this.#connection?.pauseBody(false);
  }
  notifyWhenReadParsed() {
    return !!this.#connection?.notifyWhenReadParsed();
  }
  #listOfFields() {
    this.#flags |= FIELDS_READ;
    if (areJoined(this.#fields)) this.#fields = splitFields(this.#fields);
    return this.#fields;
  }
  takeRawHeaders() {
    const fields = this.#listOfFields();
    return ((this.#fields = undefined), fields);
  }
  /** The module joins fields of the same name itself. */
  headersObject() {
    return this.#listOfFields()?.length ? $sys.objectOfFields(this.#fields) : undefined;
  }
  takeRequestTrailers() {
    const fields = this.#requestTrailers;
    return ((this.#requestTrailers = undefined), fields);
  }

  // The response

  get flags() {
    const flags = this.#flags & (CLOSED | COMPLETED) ? this.#flags : this.#flags | PENDING;
    return flags & DONE || !this.#connection?.isClosing ? flags : flags | CLOSED;
  }
  get finished() {
    return !!(this.#flags & COMPLETED);
  }
  get bufferedAmount() {
    return this.#flags & (CLOSED | COMPLETED) ? 0 : this.#flags & HOLDS ? this.#heldSize : this.#connection.unsent;
  }
  get onwritable() {
    return this.#flags & DONE ? undefined : this.#onwritable?.f;
  }
  set onwritable(f) {
    this.#onwritable = this.#flags & (CLOSED | COMPLETED) ? undefined : inContext(f);
    if (this.#onwritable && this.#flags & CURRENT && this.#connection.unsent) this.#awaitsDrain = true;
  }
  #put(before, data, after) {
    if (this.#flags & CURRENT) return this.#connection.send(before, data, after);
    const held = (this.#held ??= []);
    const isCopy = ArrayBuffer.isView(data);
    if (hasBuffer(data)) require("./attached").holdViews(data);
    for (const piece of isCopy ? copiesOf(data, 0)[0] : [data]) (held.push([before, piece, "", isCopy]), (before = ""));
    held.at(-1)[2] = after;
    this.#heldSize += data.length;
  }
  writeContinue() {
    this.writeInformational("HTTP/1.1 100 Continue\r\n\r\n");
  }
  writeInformational(chunk, encoding) {
    const data = dataOf(chunk, Buffer.isEncoding(encoding) && encoding);
    if (!(this.flags & DONE)) (this.#put("", data, ""), this.#connection.uncork());
  }
  setTrailers(text) {
    if (!(this.flags & DONE)) this.#heldSize += (this.#trailers = narrowed(`${text}`)).length;
  }
  writeHead(code = 200, message, fields, bits, seconds) {
    [code, message] = [code & 65535, message == null ? "" : narrowed(`${message}`)];
    let [lines, hasLength, hasEncoding] = ["", false, false];
    for (let n = 0; n + 1 < fields.length; n += 2) {
      const name = `${fields[n]}`;
      hasLength ||= name.length === 14 && name.toLowerCase() === "content-length";
      hasEncoding ||= name.length === 17 && name.toLowerCase() === "transfer-encoding";
      lines += `${name}: ${fields[n + 1]}\r\n`;
    }
    if (this.#flags & (COMPLETED | ENDED)) throw codedError("ERR_STREAM_ALREADY_FINISHED", "Stream is already ended");
    if (this.flags & CLOSED) return;
    if (this.#hasHead) throw codedError("ERR_HTTP_HEADERS_SENT", "Stream already started");

    const head = `${statusLine(code, message)}${narrowed(lines)}${automaticLines(bits, seconds)}`;
    this.#framing = (bits >> 5) & 3 || (code < 200 || code === 204 ? NOTHING : hasLength ? COUNTED : UNDECIDED);
    [this.#hasHead, this.#head, this.#hasEncoding] = [true, head, hasEncoding];
    this.#heldSize += head.length;
  }
  /** As terminateHeaders. The length is that of the whole body, or -1. */
  #takeHead(length) {
    if (!this.#hasHead) this.writeHead(200, "", [], DATE | (this.#isLast ? CLOSE : 0));
    const head = this.#head;
    this.#head = "";
    if (!head || this.#framing !== UNDECIDED) return head && `${head}\r\n`;
    if (length >= 0 && !this.#hasEncoding && (this.#isAncient || !this.#trailers))
      return ((this.#framing = COUNTED), `${head}Content-Length: ${length}\r\n\r\n`);
    this.#framing = this.#isAncient ? UNTIL_CLOSE : CHUNKED;
    return this.#isAncient || this.#hasEncoding ? `${head}\r\n` : `${head}Transfer-Encoding: chunked\r\n\r\n`;
  }
  flushHeaders() {
    if (!(this.flags & DONE)) (this.#put(this.#takeHead(-1), "", ""), this.#connection.uncork());
  }
  #checkLength({ length }, strictLength, isEnd) {
    if (strictLength === undefined) return;
    const [actual, expected] = [this.#written + length, Math.max(Math.trunc(strictLength) || 0, 0)];
    if (isEnd ? actual !== expected : actual > expected)
      throw codedError(
        "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
        `Response body's content-length of ${actual} byte(s) does not match the content-length of ${expected} byte(s) set in header`,
      );
  }
  /** Returns the number of bytes, or less than 0 if they wait. */
  #send(data, strictLength, isEnd, isFirst) {
    if (this.#flags & (COMPLETED | ENDED)) throw codedError("ERR_STREAM_WRITE_AFTER_END", "Stream already ended");
    if (this.flags & CLOSED) return isEnd ? undefined : 0;
    this.#checkLength(data, strictLength, isEnd);
    const { length } = data;
    const head = this.#takeHead(isEnd ? length : -1);
    const last = isEnd && this.#framing === CHUNKED ? `0\r\n${this.#trailers}\r\n` : "";
    if (length && this.#framing === CHUNKED) this.#put(`${head}${length.toString(16)}\r\n`, data, `\r\n${last}`);
    else this.#put(head, isEnd && this.#framing === NOTHING ? "" : data, last);
    this.#written += length;
    if (isEnd) this.#flags |= ENDED;
    if (this.#flags & HOLDS) return -length - 1;
    this.#connection.countWritten(length);
    if (isEnd) return this.#finish() ? length : -length - 1;
    this.#connection.uncorkSoon(isFirst);
    return this.#connection.unsent ? -(length || 1) : length;
  }
  /** Returns whether everything has been sent. */
  #finish() {
    const connection = this.#connection;
    (connection.pauseBody(false), connection.finishResponse(this.#framing === UNTIL_CLOSE));
    if ((this.#awaitsDrain = connection.unsent > 0)) return false;
    return (this.#complete(0), true);
  }
  #dataOf(chunk, encoding) {
    return dataOf(chunk, encoding, this.#flags & HOLDS && (typeof chunk === "string" || this.#connection?.isCrowded));
  }
  write(chunk, encoding, _, strictLength) {
    return this.#send(this.#dataOf(chunk, encoding), strictLength, false);
  }
  end(chunk, encoding, _, strictLength) {
    return this.#send(this.#dataOf(chunk, encoding), strictLength, true);
  }
  #sendFirst(code, message, fields, chunk, encoding, strictLength, bits, seconds, isEnd) {
    [code, message] = [code === undefined ? 200 : +code, message == null ? "" : `${message}`];
    const data = this.#dataOf(chunk, encoding);
    if (this.#flags & (CLOSED | COMPLETED)) throw codedError("ERR_STREAM_ALREADY_FINISHED", "Stream is already ended");
    (this.#checkLength(data, strictLength, isEnd), this.writeHead(code, message, fields, bits, seconds));
    return this.#send(data, undefined, isEnd, true);
  }
  writeHeadAndWrite(code, message, fields, chunk, encoding, _, strictLength, bits, seconds) {
    return this.#sendFirst(code, message, fields, chunk, encoding, strictLength, bits, seconds, false);
  }
  writeHeadAndEnd(code, message, fields, chunk, encoding, strictLength, bits, seconds) {
    return this.#sendFirst(code, message, fields, chunk, encoding, strictLength, bits, seconds, true);
  }
  /** Its turn has come. */
  start() {
    const [flags, connection, held] = [this.#flags, this.#connection, this.#held];
    if ((flags & (HOLDS | CLOSED | COMPLETED)) !== HOLDS || (flags & (THREW | ENDED)) === THREW) return false;
    for (const part of held ?? []) {
      const data = part[1];
      if (!(data instanceof Borrowed)) continue;
      part[1] = dataOf(data.chunk, data.encoding);
      if (hasBuffer(data)) require("./attached").releaseViews(data);
      // Pinning keeps its length. Any other would not fit its framing.
      if (part[1].length !== data.length) return false;
    }
    if (!connection.startResponse(this, this.#isLast)) return false;
    [this.#flags, this.#held] = [(flags & ~HOLDS) | CURRENT, undefined];
    if (!held) return true;
    for (const part of held) connection.send(...part);
    (connection.countWritten(this.#written), connection.uncork());
    if (flags & ENDED ? !this.#finish() : (this.#awaitsDrain = connection.unsent > 0)) return true;
    const callback = this.#onwritable;
    this.#onwritable = undefined;
    return (callback && guarded(callback.context, callback.f, 0), true);
  }
  abort() {
    const connection = this.#connection;
    if (this.#flags & DONE || !(this.#flags & CURRENT)) return;
    if (connection.closeAfterMessage(this.#flags & IN_LISTENER) || !this.#hasHead) return;
    (connection.dropCorked(), connection.setCut(true));
    (connection.pauseBody(false), this.onClosed(), connection.finishResponse(true), this.#complete(0));
  }
}
// Bun's class has none, and the constructors of the program's requests are given the handle.
delete NodeHTTPResponse.prototype.constructor;

module.exports = { areJoined, NodeHTTPResponse, guarded };
