// Writes a stream to a response, a request or a file, as assignToStream in BunStreamSource.cpp.
//
// A sink has "write(chunk)", which copies a text or bytes and returns their count, "flush(waits)", "end()" and "fail(error)".
// One of the last two is called, once, unless the drain is aborted first. "blocked" is a promise while the sink has enough.
// It may have "start(highWaterMark)", "pullFailed(thrown)", "resultOfWrite(count)" for a direct stream, and a "name" for errors.
// The result has "abort(reason)", for when the other side has gone.

const { tag, listStatics, codedTypeError, piecesOf } = require("./interfaces");
const { OPEN, CLOSED, DONE, react, asPromise, quietly, Lock } = require("./readable");

function writeTo(sink, chunk) {
  if (typeof chunk === "string" || $prelude.tellsItsLength(chunk)) return sink.write(chunk);
  const valid = require("./direct").validChunk(chunk);
  if (!$prelude.isHost(valid)) return sink.write(valid);
  let count = 0;
  for (const piece of piecesOf(valid)) count += sink.write(piece);
  return count;
}
const closedSinkError = name =>
  new Error(
    `This ${name} has already been closed. A "direct" ReadableStream terminates its underlying socket once \`async pull()\` returns.`,
  );

/** Also the request for each read. */
class Pump {
  #source;
  /** Undefined once it has been told of the end. */
  #sink;
  #lock;
  #chunks = [];
  #at = 0;
  constructor(source, sink) {
    this.#source = source;
    this.#sink = sink;
  }
  start() {
    const source = this.#source;
    source.feed?.noteSink?.();
    try {
      this.#lock = new Lock(source);
      source.markConsumed();
      const many = (source.readerInEngine ?? this.#lock).readMany();
      if (many instanceof Promise) return react(many, this.#takeMany, error => this.#fail(error));
      this.#takeMany(many);
    } catch (error) {
      if (source.hasFailedToOpen) source.markConsumed();
      this.#fail(error);
    }
  }
  #takeMany = ({ value, done }) => {
    if (done) this.#source.finish();
    if (this.#sink) ((this.#chunks = value), this.#advance());
  };
  #read() {
    const reader = this.#source.readerInEngine;
    if (!reader) return this.#source.read(this);
    const take = ({ value, done }) => this.#takeMany({ value: done ? [] : [value], done });
    react(reader.read(), take, error => this.#fail(error));
  }
  #advance = () => {
    const [sink, chunks] = [this.#sink, this.#chunks];
    try {
      while (this.#sink && this.#at < chunks.length) {
        const chunk = chunks[this.#at];
        chunks[this.#at++] = undefined;
        writeTo(sink, chunk);
        if (sink.blocked) return react(sink.blocked, this.#advance, error => this.#fail(error));
      }
      if (!this.#sink) return;
      this.#at = chunks.length = 0;
      if (this.#source.state === OPEN) return this.#read();
      if (this.#source.state !== CLOSED) throw this.#source.error;
    } catch (error) {
      return this.#fail(error);
    }
    this.#sink = undefined;
    (sink.end(), this.#lock.release());
  };
  resolve({ value, done }) {
    if (!done) this.#chunks.push(value);
    react(DONE, this.#advance);
  }
  reject() {
    react(DONE, this.#advance);
  }
  #fail(error) {
    const sink = this.#sink;
    this.#lock || !this.#source.isLocked ? this.abort(error) : (this.#sink = undefined);
    sink?.fail(error);
  }
  abort(reason) {
    if (!this.#sink) return;
    this.#sink = undefined;
    this.#chunks.length = 0;
    quietly(this.#source.cancel(reason));
  }
}

/** Between a direct stream and a sink. */
class Tap {
  isAborted = false;
  constructor(source, sink) {
    this.source = source;
    this.steps = source.takeFeed();
    this.sink = sink;
    this.name = sink.name ?? "HTTPResponseSink";
  }
  /** Undefined if the other side has gone. */
  openSink() {
    if (this.sink || this.isAborted) return this.sink;
    throw closedSinkError(this.name);
  }
  #detach(reason) {
    this.source.isHeld = false;
    reason ? this.source.fail(reason) : this.source.finish();
  }
  close(reason) {
    const { sink } = this;
    if (!sink) return;
    this.sink = this.steps = undefined;
    try {
      return reason ? sink.fail(reason) : sink.end();
    } finally {
      this.#detach(reason);
    }
  }
  abort(reason) {
    const { sink, steps } = this;
    if (!sink) return;
    this.sink = this.steps = undefined;
    this.isAborted = true;
    (this.#detach(), quietly(steps.cancel(reason)));
  }
  start() {
    const { source, steps, sink } = this;
    if (!steps.onPull) return this.close();
    sink.start?.(steps.limit >= 64 ? steps.limit : 64);
    ((source.isHeld = true), source.markConsumed());
    const fail = error => void (this.sink?.pullFailed?.(error), this.close(error || new Error("pull() rejected")));
    try {
      const pulled = asPromise(steps.pull(new ReadableSinkController(this)));
      if (pulled) react(pulled, () => void this.close(), fail);
    } catch (error) {
      // Even if it has closed the sink first.
      (sink.pullFailed?.(error), fail(error));
    }
  }
}
const SINK_IDS = {
  ArrayBufferSink: 0,
  FileSink: 2,
  HTTPResponseSink: 4,
  HTTPSResponseSink: 5,
  FetchRequestBodySink: 7,
};
let tapOf;
class ReadableSinkController {
  #tap;
  constructor(tap) {
    this.#tap = tap;
  }
  close(error = undefined) {
    tapOf(this).close(error);
  }
  flush(wait) {
    const sink = tapOf(this).openSink();
    return sink ? sink.flush(wait === true) : 0;
  }
  end() {
    return tapOf(this).close();
  }
  start(options) {
    const limit = options?.highWaterMark;
    tapOf(this)
      .openSink()
      ?.start?.(typeof limit === "number" ? limit : undefined);
  }
  write(chunk) {
    const sink = tapOf(this).openSink();
    const count = sink ? writeTo(sink, chunk) : 0;
    return sink?.resultOfWrite?.(count) ?? count;
  }
  get sinkId() {
    return SINK_IDS[tapOf(this).name];
  }
  static {
    tapOf = o => {
      if ($isObject(o) && #tap in o) return o.#tap;
      throw codedTypeError("ERR_INVALID_THIS", "Expected this to be instanceof ReadableSinkController");
    };
    listStatics(tag(this.prototype, this.name), "close", "flush", "end", "start", "write");
    delete this.prototype.constructor;
  }
}

function drain(source, sink) {
  const link = source.direct && !source.isLocked ? new Tap(source, sink) : new Pump(source, sink);
  // The stream may abort it before this returns.
  sink.attach?.(link);
  return (link.start(), link);
}

module.exports = { drain, closedSinkError };
