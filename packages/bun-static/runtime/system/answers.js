// How Bun.serve sends a Response, and what it sends without one.

const { NULL, EMPTY, TEXT, BYTES, BLOB, STREAM, USED, FAILED } = require("./bodies");
const { WAS_TEXT, partOfBytes } = require("./contents");
const { codedTypeError } = require("./interfaces");
const { call, flushSoon } = require("./serving");

/** "Framing" of exchange.rs. */
const [WITH_BYTES, WITH_FILE, WITH_STREAM, LENGTH_OF_BYTES, HEAD_OF_STREAM, HEAD_OF_UNKNOWN, HEAD, LAST_HEAD] = [
  0, 1, 2, 3, 4, 5, 6, 7,
];
const [PLAIN_TYPE, HTML_TYPE] = ["text/plain;charset=utf-8", "text/html;charset=utf-8"];
const [LINE_OF_TEXT, LINE_OF_BYTES] = [`content-type\n${PLAIN_TYPE}\n`, "content-type\napplication/octet-stream\n"];
const EISDIR = -21;
const FILE_STATUSES = {
  __proto__: null,
  ENOENT: 404,
  ENOTDIR: 404,
  EISDIR: 404,
  ENAMETOOLONG: 404,
  EACCES: 403,
  EPERM: 403,
};

const isSendable = ({ status }) => status >= 100 && status <= 999;
const hasNoBody = status => status < 200 || status === 204 || status === 205 || status === 304;
const printError = error => $prelude.printError(require("./printedErrors").reportOf(error));
let hasFailed = false;
/** For an error that no handler has taken. The server goes on, but a process that later ends by itself has failed. */
function reportError(error) {
  printError(error);
  if (!hasFailed) process.once("beforeExit", () => (process.exitCode = 1));
  hasFailed = true;
}

/** The natives take fields as one text, in which each name and each value ends in a line feed. */
const line = (name, value) => (value.includes("\n") ? "" : `${name}\n${value}\n`);
function linesOf(list) {
  let lines = "";
  for (let n = 0; n < list.length; n += 2) lines += line(list[n].spelling, list[n + 1]);
  return lines;
}
/** With the cookies that the program has changed in the request. */
function linesFor(exchange, fields) {
  const lines = fields ? linesOf(fields.forResponse()) : "";
  if (!exchange.cookies) return lines;
  const { changesOf } = require("./cookies");
  try {
    return changesOf(exchange.cookies).reduce((all, cookie) => all + line("Set-Cookie", cookie), lines);
  } catch (tooLong) {
    return (printError(tooLong), lines);
  }
}
/** The line for the Content-Length that the program has given, if that is a number. */
function claimedLength(fields) {
  const length = fields?.get("content-length");
  return length != null && /^\d{1,19}$/.test(length) ? line("content-length", length) : "";
}

/** The last lines come after those that Bun derives from the body. */
function answerWith(exchange, framing, { status, fields }, content, lastLines = "", part, from = 0, size = 0, end = 0) {
  const name = part && !fields?.has("content-disposition") && part.shownName;
  exchange.unsent = content;
  // prettier-ignore
  exchange.advance($sys.exchangeAnswer, [
    exchange.id, framing, status, linesFor(exchange, fields), lastLines, content,
    fields?.get("content-type") ?? 0, part?.type ?? "", !!(part?.facts & WAS_TEXT) || !!part?.isAscii, typeof name === "string" ? name : 0, from, size, end,
  ]);
}
function send(exchange, answer) {
  const { status, fields, body } = answer;
  const { kind, content } = body;
  exchange.mayUpgrade = false;
  if (hasNoBody(status)) {
    if (kind === STREAM) discard(answer);
    return status === 304
      ? answerWith(exchange, HEAD, answer, "", claimedLength(fields))
      : answerWith(exchange, WITH_BYTES, answer, "");
  }
  const isHead = exchange.method === "HEAD";
  const framing = isHead ? LENGTH_OF_BYTES : WITH_BYTES;
  if (kind === BYTES && $prelude.isHost(content)) return sendHuge(exchange, answer, partOfBytes(content));
  if (kind === BLOB && $prelude.isHost(content.bytes)) return sendHuge(exchange, answer, content);
  if (kind === TEXT || kind === BYTES) {
    const type = fields?.has("content-type") ? "" : body.wasText ? LINE_OF_TEXT : LINE_OF_BYTES;
    return sendPlain(exchange, status, linesFor(exchange, fields) + type, body.take(), framing);
  }
  if (kind === BLOB) {
    if (!isHead) body.take();
    return content.file ? sendFile(exchange, answer, content) : sendBlob(exchange, framing, answer, content);
  }
  if (isHead) return sendHead(exchange, answer);
  if (kind === NULL || kind === EMPTY) return answerWith(exchange, WITH_BYTES, answer, "");
  // A stream in a new Response only fails once it is read.
  if (kind === FAILED && (answer.url || !body.hasFailedStream)) return exchange.fail(body.take());
  if (kind === USED || (body.isDisturbed && !body.stream)) {
    const advice = "A Response body can only be sent once; create a new Response for each request.";
    return exchange.fail(codedTypeError("ERR_BODY_ALREADY_USED", `Response body already used. ${advice}`));
  }
  if (body.isLocked) {
    const error = new Error("Stream already used, please create a new one");
    return exchange.fail(Object.assign(error, { code: "ERR_STREAM_CANNOT_PIPE" }));
  }
  answerWith(exchange, WITH_STREAM, answer, "");
  if (exchange.isOver) return discard(answer);
  const source = body.source();
  body.take();
  (exchange.outflow = new Outflow(exchange, answer.head)).take(source);
}
function sendBlob(exchange, framing, answer, part) {
  const [{ status, fields }, { bytes }] = [answer, part];
  const isFile = bytes.length === part.embeddedSize && status === 200 && !fields?.has("content-range");
  const range = isFile && rangeFor(exchange, fields, bytes.length);
  if (!range) return answerWith(exchange, framing, answer, bytes, "", part);
  if (range === 1) return refuseRange(exchange, fields, bytes.length);
  const lines = linesOfRange(range.join("-"), bytes.length);
  answerWith(exchange, framing, { status: 206, fields }, bytes.subarray(range[0], range[1] + 1), lines, part);
}
/** Bytes that only the engine has room for go in chunks. */
function sendHuge(exchange, answer, part) {
  const { status, fields } = answer;
  // A stream gets no type by default.
  const type =
    part.type || fields?.has("content-type")
      ? ""
      : part.facts & WAS_TEXT || part.isAscii
        ? LINE_OF_TEXT
        : LINE_OF_BYTES;
  if (exchange.method === "HEAD")
    return answerWith(exchange, HEAD, answer, "", type + line("content-length", `${part.bytes.length}`), part);
  answer.body.take();
  if (type) sendPlain(exchange, status, linesFor(exchange, fields) + type, "", WITH_STREAM);
  else answerWith(exchange, WITH_STREAM, answer, "", "", part);
  if (!exchange.isOver) (exchange.outflow = new Outflow(exchange)).take(part.source());
}
/** For a body whose length only the fields can tell. */
function sendHead(exchange, answer) {
  const { fields, body } = answer;
  if (body.kind === STREAM) return (discard(answer), answerWith(exchange, HEAD_OF_STREAM, answer, ""));
  if (fields?.has("transfer-encoding")) return answerWith(exchange, HEAD_OF_STREAM, answer, "");
  const length = claimedLength(fields);
  answerWith(exchange, length ? HEAD : body.kind === EMPTY ? LENGTH_OF_BYTES : HEAD_OF_UNKNOWN, answer, "", length);
}
/** Tells the source of a body that nobody will read it. */
function discard(answer) {
  if (answer?.body.kind !== EMPTY) answer?.body.discard();
}

// Files

function sendFile(exchange, answer, part) {
  const { target, limit, isSlice } = part.file;
  const isPath = typeof target !== "number";
  const total = $sys.exchangeOpen(exchange.id, target, isPath ? -1 : target);
  if (total < 0) return failToOpen(exchange, total, target);
  const isHead = exchange.method === "HEAD";
  if (total === Infinity)
    return answerWith(exchange, isHead ? HEAD_OF_UNKNOWN : WITH_FILE, answer, "", "", part, 0, total, limit);

  let { status } = answer;
  let from = Math.min(part.file.from, total);
  let size = Math.min(limit, total - from);
  let lines = "";
  const isPart = isPath && isSlice && !part.range.endsLikeStream && size !== total;
  if (answer.fields?.has("content-range")) {
    if (isPart) status = 206;
  } else if (isPart && !answer.fields)
    [status, lines] = [206, line("content-range", `bytes ${from}-${from + Math.max(size - 1, 0)}/*`)];
  else if (status === 200 && !part.file.from && (limit === Infinity || limit === total)) {
    const range = rangeFor(exchange, answer.fields, total);
    if (range === 1) return refuseRange(exchange, answer.fields, total);
    if (range)
      [status, from, size, lines] = [206, range[0], range[1] - range[0] + 1, linesOfRange(range.join("-"), total)];
  }
  lines = line("content-length", `${size}`) + lines;
  answerWith(
    exchange,
    isHead || !size ? HEAD : WITH_FILE,
    { status, fields: answer.fields, body: answer.body },
    "",
    lines,
    part,
    from,
    size,
  );
}
const linesOfRange = (text, total) => line("content-range", `bytes ${text}/${total}`) + line("accept-ranges", "bytes");
const refuseRange = (exchange, fields, total) =>
  sendPlain(exchange, 416, linesOf(fields?.forResponse() ?? []) + linesOfRange("*", total), "", WITH_BYTES);
/** The first and the last byte, or 0 for all, or 1 for none. */
function rangeFor(exchange, fields, total) {
  const [range, condition] = [exchange.firstField("range"), exchange.firstField("if-range")];
  if (!range || !["GET", "HEAD"].includes(exchange.method)) return 0;
  return call($sys.serverRange, [
    total,
    range,
    condition ?? "",
    fields?.get("etag") ?? "",
    fields?.get("last-modified") ?? "",
  ]);
}
function failToOpen(exchange, errno, target) {
  const path = typeof target === "number" ? undefined : target;
  const error = require("./errors").systemError(
    errno,
    errno === EISDIR ? "read" : path === undefined ? "fstat" : "open",
    path,
  );
  if (errno === EISDIR) error.message = "Cannot stream a directory as a response body";
  if (path === undefined) error.fd = target;
  exchange.fail(error, exchange.hasCalledErrorHandler ? 500 : FILE_STATUSES[error.code]);
}

// Streams

/** "Head" of src/runtime/webcore/static_tier.rs. */
const [AT_ONCE, NEVER] = [0, 2];
const CORK_SIZE = 16384;

/** The sink for drain.js. */
class Outflow {
  #exchange;
  #draining;
  /** Shorter chunks are collected until the end of the turn. If the stream ends first, it gets a Content-Length. */
  #chunkSize = 2048;
  #written = 0;
  #lastCount = 0;
  /** The resolvers of "blocked", and those of a flush or an end that waits for the socket. */
  #writing;
  #flushing;
  #isDone = false;
  /** When the head leaves. Until then, the "error" handler can still answer instead. */
  #head;
  constructor(exchange, head = AT_ONCE) {
    this.#exchange = exchange;
    this.#head = head;
  }
  get name() {
    return this.#exchange.listener.protocol === "https" ? "HTTPSResponseSink" : "HTTPResponseSink";
  }
  get id() {
    return this.#exchange.listener.protocol === "https" ? 5 : 4;
  }
  /** A promise while the socket takes no more. */
  get blocked() {
    return this.#writing?.promise;
  }
  start(chunkSize) {
    if (chunkSize > 0) this.#chunkSize = chunkSize;
  }
  take(source) {
    if (this.#head === AT_ONCE) flushSoon(this);
    require("./readable").drain(source, this);
  }
  attach(draining) {
    this.#draining = draining;
  }
  /** Takes "progress" of exchange.rs. */
  #countOf(progress) {
    if (!(progress < 0)) return progress || 0;
    if (!this.#isDone) this.#writing ??= Promise.withResolvers();
    return -1 - progress;
  }
  write(chunk) {
    if (this.#isDone || this.#head === NEVER || !chunk.length) return 0;
    this.#head = AT_ONCE;
    flushSoon(this);
    // Once the body is under way, short chunks fill as much as Bun's corked socket would take.
    const limit = this.#chunkSize;
    const size = this.#written >= limit && chunk.length < limit ? Math.max(limit, CORK_SIZE) : limit;
    this.#lastCount = this.#countOf(call($sys.exchangeWrite, [this.#exchange.id, chunk, size]));
    this.#written += this.#lastCount;
    return this.blocked ?? this.#lastCount;
  }
  flush(waits) {
    const count = this.#isDone ? 0 : this.#countOf(call($sys.exchangeFlush, [this.#exchange.id]));
    if (!waits) return count;
    return this.#writing ? this.#flushed() : Promise.resolve(count);
  }
  #flushed() {
    return (this.#flushing ??= Promise.withResolvers()).promise;
  }
  end() {
    if (this.#isDone) return 0;
    this.#isDone = true;
    this.#exchange.advance($sys.exchangeEnd, [this.#exchange.id]);
    return this.#exchange.isOver ? this.#written : this.#flushed();
  }
  fail(error) {
    if (this.#isDone) return;
    this.#isDone = true;
    if (this.#head !== AT_ONCE) return ((this.#exchange.outflow = undefined), this.#exchange.fail(error));
    if (error != null) printError(error);
    call($sys.exchangeClose, [this.#exchange.id]);
    this.#exchange.onEnd();
  }
  abort(reason) {
    this.onWritable();
    if (this.#isDone) return;
    this.#isDone = true;
    this.#draining?.abort(reason);
  }
  onWritable() {
    (this.#writing?.resolve(this.#lastCount), this.#flushing?.resolve(0));
    this.#writing = this.#flushing = undefined;
  }
}

// Bun's own answers

function sendPlain(
  exchange,
  status,
  lines,
  content,
  framing = exchange.method === "HEAD" ? LENGTH_OF_BYTES : WITH_BYTES,
) {
  exchange.unsent = content;
  exchange.mayUpgrade = false;
  exchange.advance($sys.exchangeAnswer, [exchange.id, framing, status, lines, "", content, ""]);
}
const refuseVersion = exchange => sendPlain(exchange, 426, line("Sec-WebSocket-Version", "13"), "", LAST_HEAD);
/** The handler has not returned a Response. */
function sendNothing(exchange) {
  if (!exchange.listener.development) return sendPlain(exchange, 204, "", "", WITH_BYTES);
  if (exchange.firstField("sec-fetch-dest") !== "document")
    return sendPlain(exchange, 200, LINE_OF_TEXT, "Welcome to Bun! To get started, return a Response object.");
  sendPlain(
    exchange,
    200,
    line("content-type", HTML_TYPE) + line("content-encoding", "gzip"),
    $sys.serverWelcomePage()[0],
  );
}
function sendError(exchange, error, status) {
  const { development } = exchange.listener;
  if (status === 500) reportError(error);
  else if (development) printError(error);
  if (status !== 500) return sendPlain(exchange, status, "", "", WITH_BYTES);
  if (!development) return sendPlain(exchange, 500, line("content-type", "text/plain"), "Something went wrong!");
  const title = `${exchange.method} - ${exchange.shownTarget} failed`;
  $prelude.printError(`${title}\n`);
  sendPlain(
    exchange,
    500,
    line("content-type", HTML_TYPE),
    errorPage(title, error),
    exchange.method === "HEAD" ? HEAD : WITH_BYTES,
  );
}
function errorPage(title, error) {
  const [text, ...stack] = require("./printedErrors")
    .reportOf(error)
    .replace(/\x1b\[[\d;]*m/g, "")
    .trimEnd()
    .split(/\n +at /);
  const [, name = "Error", message] = /^(?:error|(.*?)): ([^]*)/.exec(text) ?? ["", undefined, text];
  // The function, the file, the line and the column.
  const frames = stack.flatMap(frame => /^(?:([^(]*) \()?([^(]*):(\d+):(\d+)\)?$/.exec(frame)?.slice(1) ?? []);
  return $sys.serverErrorPage(title, process.cwd(), name, message, frames.join("\n"))[0];
}

module.exports = {
  PLAIN_TYPE,
  discard,
  isSendable,
  line,
  linesFor,
  refuseVersion,
  reportError,
  send,
  sendError,
  sendNothing,
};
