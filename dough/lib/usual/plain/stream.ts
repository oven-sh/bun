"use dough";
import { StringDecoder } from "typed:string_decoder";
import { EventEmitter } from "./events.ts";

let mostBytes = 65536, mostObjects = 16;
const nothing = () => {}, kCallback = Symbol("kCallback"), kOnFinished = Symbol("kOnFinished");
const failure = (code, message) => $$coded("Error", code, message);
const isMissing = name => failure("ERR_METHOD_NOT_IMPLEMENTED", `The ${name} method is not implemented`);
const isDestroyedFor = name => failure("ERR_STREAM_DESTROYED", `Cannot call ${name} after a stream was destroyed`);
const isEarly = () => failure("ERR_STREAM_PREMATURE_CLOSE", "Premature close");
const isRepeated = () => failure("ERR_MULTIPLE_CALLBACK", "Callback called multiple times");
const isNull = () => $$coded("TypeError", "ERR_STREAM_NULL_VALUES", "May not write null values to stream");

function notAChunk(chunk) {
  try {
    $$mustBe("chunk", "of type string or an instance of Buffer, TypedArray, or DataView", chunk);
  } catch (e) {
    return e;
  }
}

function asBuffer(view) {
  $$check(view instanceof Uint8Array);
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
}

function below(f, base) {
  Object.setPrototypeOf(f.prototype, base.prototype);
  Object.setPrototypeOf(f, base);
}

function getters(proto, all) {
  for (const name of Object.keys(all)) Object.defineProperty(proto, name, typeof all[name] === "function" ? { get: all[name] } : all[name]);
}

function onlyOnce(f) {
  let hasRun = false;
  return function (...args) {
    if (hasRun) return;
    hasRun = true;
    f.apply(this, args);
  };
}

export function getDefaultHighWaterMark(isForObjects) {
  return isForObjects ? mostObjects : mostBytes;
}

export function setDefaultHighWaterMark(isForObjects, value) {
  if (typeof value !== "number") $$mustBe("value", "of type number", value);
  if (!Number.isInteger(value)) $$isOutOfRange("value", "an integer", value);
  if (value < 0 || value > Number.MAX_SAFE_INTEGER) $$isOutOfRange("value", ">= 0 && <= 9007199254740991", value);
  if (isForObjects) mostObjects = value;
  else mostBytes = value;
}

function markFor(options, side, isDuplex, isForObjects) {
  const given = options?.highWaterMark ?? (isDuplex ? options?.[side] : null);
  if (given == null) return getDefaultHighWaterMark(isForObjects);
  if (Number.isInteger(given) && given >= 0) return given;
  throw $$coded("TypeError", "ERR_INVALID_ARG_VALUE", `The property 'options.${isDuplex && options.highWaterMark == null ? side : "highWaterMark"}' is invalid. Received ${$$inspected(given)}`);
}

// ── ending ──

function mark(stream, name, value) {
  if (stream._readableState) stream._readableState[name] = value;
  if (stream._writableState) stream._writableState[name] = value;
}

function either(stream, name) {
  return stream._writableState?.[name] || stream._readableState?.[name];
}

function noteError(stream, e) {
  if (!e) return;
  if (stream._writableState) stream._writableState.errored ||= e;
  if (stream._readableState) stream._readableState.errored ||= e;
}

function emitError(stream, e) {
  if (either(stream, "errorEmitted")) return;
  mark(stream, "errorEmitted", true);
  stream.emit("error", e);
}

function emitClose(stream) {
  mark(stream, "closeEmitted", true);
  if (either(stream, "emitClose")) stream.emit("close");
}

function destroyNow(stream, e, done) {
  const after = onlyOnce(error => {
    noteError(stream, error);
    mark(stream, "closed", true);
    if (typeof done === "function") done(error);
    process.nextTick(() => {
      if (error) emitError(stream, error);
      emitClose(stream);
    });
  });
  try {
    stream._destroy(e || null, after);
  } catch (thrown) {
    after(thrown);
  }
}

function destroyStream(e, done) {
  if (either(this, "destroyed")) {
    if (typeof done === "function") done();
    return this;
  }
  noteError(this, e);
  mark(this, "destroyed", true);
  const state = this._writableState ?? this._readableState;
  if (state.constructed) destroyNow(this, e, done);
  else state.afterConstruct = other => destroyNow(this, other ?? e, done);
  return this;
}

function errorOrDestroy(stream, e, isSync) {
  if (either(stream, "destroyed")) return;
  if (either(stream, "autoDestroy")) return void stream.destroy(e);
  if (!e) return;
  noteError(stream, e);
  if (isSync) process.nextTick(emitError, stream, e);
  else emitError(stream, e);
}

function construct(stream, ready) {
  if (typeof stream._construct !== "function") return;
  mark(stream, "constructed", false);
  process.nextTick(() => {
    let isCalled = false;
    const after = e => {
      if (isCalled) return errorOrDestroy(stream, e ?? isRepeated());
      isCalled = true;
      const state = stream._writableState ?? stream._readableState;
      mark(stream, "constructed", true);
      if (state.destroyed) state.afterConstruct?.(e);
      else if (e) errorOrDestroy(stream, e, true);
      else ready();
    };
    try {
      stream._construct(e => process.nextTick(after, e));
    } catch (e) {
      process.nextTick(after, e);
    }
  });
}

function undestroy() {
  const { _readableState: r, _writableState: w } = this;
  for (const name of ["closed", "closeEmitted", "destroyed", "errorEmitted"]) mark(this, name, false);
  mark(this, "constructed", true);
  mark(this, "errored", null);
  if (r) (r.reading = false), (r.ended = r.endEmitted = r.readable === false);
  if (w) (w.finalCalled = w.prefinished = false), (w.ended = w.ending = w.finished = w.writable === false);
}

export function destroy(stream, e) {
  if (!stream || !isStream(stream)) return;
  if (!e && !hasFinished(stream)) e = $$abortError(undefined);
  if (typeof stream.destroy === "function") stream.destroy(e);
  else if (typeof stream.close === "function") stream.close();
}

function isStream(x) {
  return !!x && (x._readableState || x._writableState || (typeof x.write === "function" && typeof x.on === "function") || (typeof x.pipe === "function" && typeof x.on === "function"));
}

function readsFrom(x) {
  return !!x && typeof x.pipe === "function" && typeof x.on === "function" && (!x._writableState || (!!x._readableState && x._readableState.readable !== false));
}

function writesTo(x) {
  return !!x && typeof x.write === "function" && typeof x.on === "function" && (!x._readableState || x._writableState?.writable !== false) && (!x._readableState || !!x._writableState);
}

export function isDestroyed(x) {
  return isStream(x) ? !!(x.destroyed || (x._writableState ?? x._readableState)?.destroyed) : null;
}

function hasGivenAll(x, isStrict) {
  const r = x._readableState;
  return readsFrom(x) && !r?.errored && !!(r?.endEmitted || (isStrict === false && r?.ended && r.length === 0));
}

function hasTakenAll(x, isStrict) {
  const w = x._writableState;
  return writesTo(x) && (x.writableFinished === true || (!w?.errored && !!(w?.finished || (isStrict === false && w?.ended && w.length === 0))));
}

export function isReadable(x) {
  return typeof x?.readable !== "boolean" ? null : !isDestroyed(x) && readsFrom(x) && x.readable && !hasGivenAll(x);
}

export function isWritable(x) {
  return typeof x?.writable !== "boolean" ? null : !isDestroyed(x) && writesTo(x) && x.writable && !(x.writableEnded === true || (!x._writableState?.errored && x._writableState?.ended));
}

function hasFinished(x) {
  return isDestroyed(x) || (!isReadable(x) && !isWritable(x));
}

export function isErrored(x) {
  return !!(x && either(x, "errorEmitted"));
}

export function isDisturbed(x) {
  return !!(x && (x.readableDidRead || x.readableAborted));
}

export function finished(stream, options, done) {
  if (done === undefined) (done = options), (options = {});
  if (typeof done !== "function") $$mustBe("callback", "of type function", done);
  if (!isStream(stream)) $$mustBe("stream", "an instance of ReadableStream, WritableStream, or Stream", stream);
  options ??= {};
  let tell = onlyOnce(done);
  const reads = options.readable ?? readsFrom(stream), writes = options.writable ?? writesTo(stream), { _readableState: r, _writableState: w } = stream, state = w ?? r;
  let closes = !!state && state.autoDestroy && state.emitClose && state.closed === false && readsFrom(stream) === reads && writesTo(stream) === writes;
  let isTaken = hasTakenAll(stream, false), isGiven = hasGivenAll(stream, false), isClosed = !!(stream.closed ?? state?.closed);
  const onfinish = () => {
    isTaken = true;
    if (stream.destroyed) closes = false;
    if (closes && (!stream.readable || reads)) return;
    if (!reads || isGiven) tell.call(stream);
  };
  const onend = () => {
    isGiven = true;
    if (stream.destroyed) closes = false;
    if (closes && (!stream.writable || writes)) return;
    if (!writes || isTaken) tell.call(stream);
  };
  const onerror = e => tell.call(stream, e);
  const onclosed = () => {
    const errored = either(stream, "errored");
    if (errored) tell.call(stream, errored);
    else tell.call(stream);
  };
  const onclose = () => {
    isClosed = true;
    const errored = either(stream, "errored");
    if (errored) return tell.call(stream, errored);
    if (reads && !isGiven && readsFrom(stream) && !hasGivenAll(stream, false)) return tell.call(stream, isEarly());
    if (writes && !isTaken && !hasTakenAll(stream, false)) return tell.call(stream, isEarly());
    tell.call(stream);
  };
  stream.on("end", onend);
  stream.on("finish", onfinish);
  if (options.error !== false) stream.on("error", onerror);
  stream.on("close", onclose);
  if (isClosed) process.nextTick(onclose);
  else if (w?.errorEmitted || r?.errorEmitted) closes || process.nextTick(onclosed);
  else if (!reads && (!closes || isReadable(stream)) && (isTaken || isWritable(stream) === false)) process.nextTick(onclosed);
  else if (!writes && (!closes || isWritable(stream)) && (isGiven || isReadable(stream) === false)) process.nextTick(onclosed);
  const cleanup = () => {
    tell = nothing;
    stream.removeListener("end", onend);
    stream.removeListener("finish", onfinish);
    stream.removeListener("error", onerror);
    stream.removeListener("close", onclose);
  };
  const { signal } = options;
  if (signal && !isClosed) {
    const abort = () => {
      const last = tell;
      cleanup();
      last.call(stream, $$abortError(signal.reason));
    };
    if (signal.aborted) process.nextTick(abort);
    else {
      const first = tell;
      signal.addEventListener("abort", abort, { once: true });
      tell = onlyOnce((...args) => (signal.removeEventListener("abort", abort), first.apply(stream, args)));
    }
  }
  return cleanup;
}

export function addAbortSignal(signal, stream) {
  const abort = () => stream.destroy($$abortError(signal.reason));
  if (signal.aborted) return abort(), stream;
  signal.addEventListener("abort", abort, { once: true });
  finished(stream, () => signal.removeEventListener("abort", abort));
  return stream;
}

export function Stream(options) {
  EventEmitter.call(this, options);
}
below(Stream, EventEmitter);

Stream.prototype.pipe = function pipe(to, options) {
  this.on("data", chunk => void (to.writable && to.write(chunk) === false && this.pause?.()));
  to.on("drain", () => void (this.readable && this.resume?.()));
  if (options?.end !== false) this.on("end", () => to.end());
  to.emit("pipe", this);
  return to;
};

Stream.prototype.eventNames = function eventNames() {
  return Reflect.ownKeys(this._events).filter(name => this._events[name] !== undefined);
};

function asyncDispose(isDone, label) {
  return function () {
    let e;
    if (!this.destroyed) this.destroy((e = isDone(this) ? null : $$abortError(undefined)));
    return new Promise((resolve, reject) => finished(this, other => (other && other !== e && other.name !== label ? reject(other) : resolve(null))));
  };
}

/** Bun keeps it in another form. */
const unshown = {
  [Symbol.for("nodejs.util.inspect.custom")](depth) {
    $$check(depth < 0);
    return this;
  },
  toJSON: () => $$check(false),
};

// ── reading ──

const READING = { __proto__: unshown }, WRITING = { __proto__: unshown };
$$unlisted(READING, "bufferIndex awaitDrainWriters multiAwaitDrain pipesCount");
$$unlisted(WRITING, "bufferedIndex allBuffers allNoop afterWriteTickInfo getBuffer bufferedRequestCount");

function beginReading(stream, options, isDuplex) {
  const objectMode = !!(options?.objectMode || (isDuplex && options?.readableObjectMode));
  stream._readableState = {
    __proto__: READING,
    objectMode, highWaterMark: markFor(options, "readableHighWaterMark", isDuplex, objectMode), buffer: [], length: 0, pipes: [], flowing: null, paused: null, ended: false, endEmitted: false,
    reading: false, constructed: true, sync: true, needReadable: false, emittedReadable: false, readableListening: false, resumeScheduled: false, errorEmitted: false,
    emitClose: options?.emitClose !== false, autoDestroy: options?.autoDestroy !== false, destroyed: false, errored: null, closed: false, closeEmitted: false,
    defaultEncoding: options?.defaultEncoding ?? "utf8", awaitDrain: new Set(), readingMore: false, dataEmitted: false,
    decoder: options?.encoding ? new StringDecoder(options.encoding) : null, encoding: options?.encoding || null, readable: undefined, afterConstruct: undefined,
  };
}

export function Readable(options) {
  if (!(this instanceof Readable)) return new Readable(options);
  this._events ??= { close: undefined, error: undefined, data: undefined, end: undefined, readable: undefined };
  beginReading(this, options, false);
  if (typeof options?.read === "function") this._read = options.read;
  if (typeof options?.destroy === "function") this._destroy = options.destroy;
  if (typeof options?.construct === "function") this._construct = options.construct;
  if (options?.signal) addAbortSignal(options.signal, this);
  Stream.call(this, options);
  construct(this, () => void (this._readableState.needReadable && maybeReadMore(this, this._readableState)));
}
below(Readable, Stream);
const R = Readable.prototype, on = Stream.prototype.on, off = Stream.prototype.removeListener, offAll = Stream.prototype.removeAllListeners;

R.destroy = destroyStream;
R._undestroy = undestroy;
R._destroy = (e, done) => done(e);
R[EventEmitter.captureRejectionSymbol] = function (e) {
  this.destroy(e);
};
R[Symbol.asyncDispose] = asyncDispose(stream => stream.readableEnded, "");

function flow(stream) {
  while (stream._readableState.flowing && stream.read() !== null);
}

function emitReadableNow(stream) {
  const s = stream._readableState;
  if (!s.destroyed && !s.errored && (s.length > 0 || s.ended)) {
    stream.emit("readable");
    s.emittedReadable = false;
  }
  s.needReadable = !s.flowing && !s.ended && s.length <= s.highWaterMark;
  flow(stream);
}

function emitReadable(stream) {
  const s = stream._readableState;
  s.needReadable = false;
  if (s.emittedReadable) return;
  s.emittedReadable = true;
  process.nextTick(emitReadableNow, stream);
}

function maybeReadMore(stream, s) {
  if (s.readingMore || s.reading || !s.constructed) return;
  s.readingMore = true;
  process.nextTick(() => {
    while (!s.ended && !s.reading && (s.length < s.highWaterMark || (s.flowing && s.length === 0))) {
      const before = s.length;
      stream.read(0);
      if (before === s.length) break;
    }
    s.readingMore = false;
  });
}

function addChunk(stream, s, chunk, isFirst) {
  if (s.flowing && !s.sync && s.length === 0 && stream.listenerCount("data") > 0) {
    s.awaitDrain.clear();
    s.dataEmitted = true;
    stream.emit("data", chunk);
  } else {
    s.length += s.objectMode ? 1 : chunk.length;
    if (isFirst) s.buffer.unshift(chunk);
    else s.buffer.push(chunk);
    if (s.needReadable) emitReadable(stream);
  }
  maybeReadMore(stream, s);
}

function reachEnd(stream, s) {
  if (s.ended) return;
  const rest = s.decoder?.end();
  if (rest) s.buffer.push(rest), (s.length += s.objectMode ? 1 : rest.length);
  s.ended = true;
  if (s.sync) return emitReadable(stream);
  s.needReadable = false;
  s.emittedReadable = true;
  emitReadableNow(stream);
}

function take(stream, chunk, encoding, isFirst) {
  const s = stream._readableState, hasRoom = () => !s.ended && (s.length < s.highWaterMark || s.length === 0);
  if (chunk === null) return (s.reading = false), reachEnd(stream, s), false;
  if (!s.objectMode) {
    if (typeof chunk === "string") {
      encoding ||= s.defaultEncoding;
      if (s.encoding !== encoding) chunk = isFirst && s.encoding ? Buffer.from(chunk, encoding).toString(s.encoding) : ((chunk = Buffer.from(chunk, encoding)), (encoding = ""), chunk);
    } else if (chunk instanceof Buffer) encoding = "";
    else if (ArrayBuffer.isView(chunk)) (chunk = asBuffer(chunk)), (encoding = "");
    else if (chunk !== undefined) return errorOrDestroy(stream, notAChunk(chunk)), false;
    if (!chunk || chunk.length === 0) {
      if (!isFirst) (s.reading = false), maybeReadMore(stream, s);
      return hasRoom();
    }
  }
  if (isFirst) {
    if (s.endEmitted) errorOrDestroy(stream, failure("ERR_STREAM_UNSHIFT_AFTER_END_EVENT", "stream.unshift() after end event"));
    else if (s.destroyed || s.errored) return false;
    else addChunk(stream, s, chunk, true);
    return hasRoom();
  }
  if (s.ended) return errorOrDestroy(stream, failure("ERR_STREAM_PUSH_AFTER_EOF", "stream.push() after EOF")), false;
  if (s.destroyed || s.errored) return false;
  s.reading = false;
  if (s.decoder && !encoding) {
    chunk = s.decoder.write(chunk);
    if (!s.objectMode && chunk.length === 0) return maybeReadMore(stream, s), hasRoom();
  }
  addChunk(stream, s, chunk, false);
  return hasRoom();
}

R.push = function (chunk, encoding) {
  return take(this, chunk, encoding, false);
};
R.unshift = function (chunk, encoding) {
  return take(this, chunk, encoding, true);
};
R.isPaused = function () {
  return this._readableState.paused === true || this._readableState.flowing === false;
};
R.setEncoding = function (encoding) {
  const s = this._readableState, decoder = new StringDecoder(encoding), text = s.buffer.map(chunk => decoder.write(chunk)).join("");
  s.decoder = decoder;
  s.encoding = decoder.encoding;
  s.buffer = text === "" ? [] : [text];
  s.length = text.length;
  return this;
};

function howMuch(n, s) {
  if (n <= 0 || (s.length === 0 && s.ended)) return 0;
  if (s.objectMode) return 1;
  if (n !== n) return (s.flowing || !s.decoder) && s.length > 0 ? s.buffer[0].length : s.length;
  return n <= s.length ? n : s.ended ? s.length : 0;
}

function fromBuffer(n, s) {
  if (s.length === 0) return null;
  if (s.objectMode) return s.buffer.shift();
  const join = parts => (parts.length === 1 ? parts[0] : s.decoder ? parts.join("") : Buffer.concat(parts));
  if (!n || n >= s.length) return join(s.buffer.splice(0));
  const parts = [];
  for (let left = n; left > 0; ) {
    const first = s.buffer[0];
    if (first.length <= left) parts.push(s.buffer.shift());
    else parts.push(first.slice(0, left)), (s.buffer[0] = first.slice(left));
    left -= first.length;
  }
  return join(parts);
}

function endReadable(stream) {
  const s = stream._readableState;
  if (s.endEmitted) return;
  s.ended = true;
  process.nextTick(() => {
    if (s.errored || s.closeEmitted || s.endEmitted || s.length !== 0) return;
    s.endEmitted = true;
    stream.emit("end");
    const w = stream._writableState;
    if (stream.writable && stream.allowHalfOpen === false) process.nextTick(() => void (stream.writable && !stream.writableEnded && !stream.destroyed && stream.end()));
    else if (s.autoDestroy && (!w || (w.autoDestroy && (w.finished || w.writable === false)))) stream.destroy();
  });
}

R.read = function (n) {
  const s = this._readableState;
  if (n === undefined) n = NaN;
  else if (!Number.isInteger(n)) n = Number.parseInt(n, 10);
  const asked = n;
  if (n > 2 ** 30 && n > s.highWaterMark) $$isOutOfRange("size", "<= 1GiB", n);
  if (n > s.highWaterMark) s.highWaterMark = 2 ** Math.ceil(Math.log2(n));
  if (n !== 0) s.emittedReadable = false;
  if (n === 0 && s.needReadable && ((s.highWaterMark !== 0 ? s.length >= s.highWaterMark : s.length > 0) || s.ended)) {
    if (s.length === 0 && s.ended) endReadable(this);
    else emitReadable(this);
    return null;
  }
  n = howMuch(n, s);
  if (n === 0 && s.ended) {
    if (s.length === 0) endReadable(this);
    return null;
  }
  if ((s.needReadable || s.length === 0 || s.length - n < s.highWaterMark) && !(s.ended || s.reading || s.destroyed || s.errored || !s.constructed)) {
    s.reading = s.sync = true;
    if (s.length === 0) s.needReadable = true;
    try {
      this._read(s.highWaterMark);
    } catch (e) {
      errorOrDestroy(this, e);
    }
    s.sync = false;
    if (!s.reading) n = howMuch(asked, s);
  }
  const chunk = n > 0 ? fromBuffer(n, s) : null;
  if (chunk === null) {
    s.needReadable = s.length <= s.highWaterMark;
  } else {
    s.length -= n;
    s.awaitDrain.clear();
  }
  if (s.length === 0) {
    if (!s.ended) s.needReadable = true;
    if (asked !== (chunk === null ? 0 : n) && s.ended) endReadable(this);
  }
  if (chunk !== null && !s.errorEmitted && !s.closeEmitted) {
    s.dataEmitted = true;
    this.emit("data", chunk);
  }
  return chunk;
};
R._read = function () {
  throw isMissing("_read()");
};

R.pipe = function (to, options) {
  const from = this, s = this._readableState;
  let isClean = false, ondrain;
  s.pipes.push(to);
  const unpipe = () => from.unpipe(to), onend = () => to.end(), atEnd = options?.end !== false && !to._isStdio ? onend : unpipe;
  const pause = () => {
    if (!isClean) {
      if (s.pipes.includes(to)) s.awaitDrain.add(to);
      from.pause();
    }
    if (ondrain) return;
    ondrain = () => void (s.awaitDrain.delete(to), s.awaitDrain.size === 0 && from.listenerCount("data") > 0 && from.resume());
    to.on("drain", ondrain);
  };
  const ondata = chunk => void (to.write(chunk) === false && pause());
  const onerror = e => {
    unpipe();
    to.removeListener("error", onerror);
    if (to.listenerCount("error") > 0) return;
    const state = to._writableState ?? to._readableState;
    if (state && !state.errorEmitted) errorOrDestroy(to, e);
    else to.emit("error", e);
  };
  const onclose = () => (to.removeListener("finish", onfinish), unpipe()), onfinish = () => (to.removeListener("close", onclose), unpipe());
  const onunpipe = (which, info) => {
    if (which !== from || info?.hasUnpiped !== false) return;
    info.hasUnpiped = true;
    to.removeListener("close", onclose).removeListener("finish", onfinish);
    if (ondrain) to.removeListener("drain", ondrain);
    to.removeListener("error", onerror).removeListener("unpipe", onunpipe);
    from.removeListener("end", onend).removeListener("end", unpipe).removeListener("data", ondata);
    isClean = true;
    if (ondrain && s.awaitDrain.size > 0 && (!to._writableState || to._writableState.needDrain)) ondrain();
  };
  if (s.endEmitted) process.nextTick(atEnd);
  else from.once("end", atEnd);
  to.on("unpipe", onunpipe);
  from.on("data", ondata);
  to.prependListener("error", onerror);
  to.once("close", onclose);
  to.once("finish", onfinish);
  to.emit("pipe", from);
  if (to.writableNeedDrain === true) pause();
  else if (!s.flowing) from.resume();
  return to;
};
R.unpipe = function (to) {
  const s = this._readableState;
  if (s.pipes.length === 0) return this;
  if (!to) {
    const all = s.pipes.splice(0);
    this.pause();
    for (const each of all) each.emit("unpipe", this, { hasUnpiped: false });
    return this;
  }
  const at = s.pipes.indexOf(to);
  if (at < 0) return this;
  s.pipes.splice(at, 1);
  if (s.pipes.length === 0) this.pause();
  to.emit("unpipe", this, { hasUnpiped: false });
  return this;
};
R.on = function (name, f) {
  const s = this._readableState;
  on.call(this, name, f);
  if (name === "data") {
    s.readableListening ||= this.listenerCount("readable") > 0;
    if (s.flowing !== false) this.resume();
  } else if (name === "readable" && !s.endEmitted && !s.readableListening) {
    s.readableListening = s.needReadable = true;
    s.flowing = s.emittedReadable = false;
    if (s.length > 0) emitReadable(this);
    else if (!s.reading) process.nextTick(() => this.read(0));
  }
  return this;
};
R.addListener = R.on;

function lookAtListeners(stream) {
  const s = stream._readableState;
  s.readableListening = stream.listenerCount("readable") > 0;
  if (s.resumeScheduled && s.paused === false) s.flowing = true;
  else if (stream.listenerCount("data") > 0) stream.resume();
  else if (!s.readableListening) s.flowing = null;
}

R.removeListener = function (name, f) {
  off.call(this, name, f);
  if (name === "readable") process.nextTick(lookAtListeners, this);
  return this;
};
R.off = R.removeListener;
R.removeAllListeners = function (...given) {
  offAll.apply(this, given);
  if (given[0] === "readable" || given[0] === undefined) process.nextTick(lookAtListeners, this);
  return this;
};
R.resume = function () {
  const s = this._readableState;
  if (s.destroyed) return this;
  if (!s.flowing) {
    s.flowing = !s.readableListening;
    if (!s.resumeScheduled) {
      s.resumeScheduled = true;
      process.nextTick(() => {
        if (!s.reading) this.read(0);
        s.resumeScheduled = false;
        this.emit("resume");
        flow(this);
        if (s.flowing && !s.reading) this.read(0);
      });
    }
  }
  s.paused = false;
  return this;
};
R.pause = function () {
  const s = this._readableState;
  if (s.destroyed) return this;
  if (s.flowing !== false) {
    s.flowing = false;
    this.emit("pause");
  }
  s.paused = true;
  return this;
};
R.wrap = function (old) {
  let isPaused = false;
  old.on("data", chunk => void (!this.push(chunk) && old.pause && ((isPaused = true), old.pause())));
  old.on("end", () => this.push(null));
  old.on("error", e => errorOrDestroy(this, e));
  old.on("close", () => this.destroy());
  this._read = () => void (isPaused && old.resume && ((isPaused = false), old.resume()));
  return this;
};

async function* chunksOf(stream, options) {
  let wake = nothing, error;
  const next = function (resolve) {
    if (this !== stream) return void (wake = resolve);
    wake();
    wake = nothing;
  };
  stream.on("readable", next);
  const cleanup = finished(stream, { writable: false }, e => {
    error = e ?? null;
    wake();
    wake = nothing;
  });
  try {
    for (;;) {
      const chunk = stream.destroyed ? null : stream.read();
      if (chunk !== null) yield chunk;
      else if (error) throw error;
      else if (error === null) return;
      else await new Promise(next);
    }
  } catch (e) {
    error ||= e;
    throw error;
  } finally {
    if ((error || options?.destroyOnReturn !== false) && (error === undefined || stream._readableState.autoDestroy)) destroy(stream, null);
    else stream.off("readable", next), cleanup();
  }
}

R[Symbol.asyncIterator] = function () {
  return chunksOf(this);
};
R.iterator = function (options) {
  return chunksOf(this, options);
};
R.compose = function (other, options) {
  const made = compose(this, other);
  if (options?.signal) addAbortSignal(options.signal, made);
  return made;
};

getters(R, {
  readable: {
    get() {
      const s = this._readableState;
      return !!s && s.readable !== false && !s.destroyed && !s.errorEmitted && !s.endEmitted;
    },
    set(is) {
      if (this._readableState) this._readableState.readable = !!is;
    },
  },
  readableDidRead() {
    return this._readableState.dataEmitted;
  },
  readableAborted() {
    const s = this._readableState;
    return !!(s.readable !== false && (s.destroyed || s.errored) && !s.endEmitted);
  },
  readableHighWaterMark() {
    return this._readableState.highWaterMark;
  },
  readableBuffer() {
    return this._readableState?.buffer;
  },
  readableFlowing: {
    get() {
      return this._readableState.flowing;
    },
    set(is) {
      this._readableState.flowing = is;
    },
  },
  readableLength() {
    return this._readableState.length;
  },
  readableObjectMode() {
    return this._readableState?.objectMode ?? false;
  },
  readableEncoding() {
    return this._readableState?.encoding ?? null;
  },
  errored() {
    return this._readableState?.errored ?? null;
  },
  closed() {
    return this._readableState?.closed ?? false;
  },
  destroyed: {
    get() {
      return this._readableState?.destroyed ?? false;
    },
    set(is) {
      if (this._readableState) this._readableState.destroyed = is;
    },
  },
  readableEnded() {
    return this._readableState?.endEmitted ?? false;
  },
});

Readable.from = function from(source, options) {
  if (typeof source === "string" || source instanceof Buffer) {
    return new Readable({
      objectMode: true,
      ...options,
      read() {
        this.push(source);
        this.push(null);
      },
    });
  }
  const isAsync = typeof source?.[Symbol.asyncIterator] === "function";
  if (!isAsync && typeof source?.[Symbol.iterator] !== "function") $$mustBe("iterable", "an instance of Iterable", source);
  const it = isAsync ? source[Symbol.asyncIterator]() : source[Symbol.iterator](), made = new Readable({ objectMode: true, highWaterMark: 1, ...options });
  let isReading = false, waits = isAsync;
  const hand = value => {
    if (value !== null) return made.push(value) || (isReading = false);
    isReading = false;
    throw isNull();
  };
  const later = async first => {
    try {
      if (first && !hand(await first)) return;
      for (;;) {
        const { value, done } = isAsync ? await it.next() : it.next();
        if (done) return void made.push(null);
        if (!hand(typeof value?.then === "function" ? await value : value)) return;
      }
    } catch (e) {
      made.destroy(e);
    }
  };
  const now = () => {
    try {
      for (;;) {
        const { value, done } = it.next();
        if (done) return void made.push(null);
        if (typeof value?.then === "function") return (waits = true), later(value);
        if (!hand(value)) return;
      }
    } catch (e) {
      made.destroy(e);
    }
  };
  const close = async e => {
    if (e != null && typeof it.throw === "function") {
      const { value, done } = await it.throw(e);
      await value;
      if (done) return;
    }
    if (typeof it.return === "function") await (await it.return()).value;
  };
  made._read = () => void (isReading || ((isReading = true), waits ? later() : now()));
  made._destroy = (e, done) => void close(e).then(() => process.nextTick(done, e), other => process.nextTick(done, other || e));
  return made;
};
Readable.wrap = (old, options) => new Readable({ objectMode: old.readableObjectMode ?? true, ...options, destroy: (e, done) => (destroy(old, e), done(e)) }).wrap(old);

const SKIPPED = Symbol(), OVER = Symbol();

async function* mapped(source, f, options) {
  const most = options?.concurrency ?? 1, room = most + (options?.highWaterMark ?? most - 1), signal = options?.signal ?? new AbortController().signal, queue = [];
  let wake, resume, isDone = false, running = 0;
  const mayGoOn = () => void (resume && !isDone && running < most && queue.length < room && (resume(), (resume = null)));
  const after = () => (running--, mayGoOn());
  (async () => {
    try {
      for await (const item of source) {
        if (isDone) return;
        if (signal.aborted) throw $$abortError(signal.reason);
        let result;
        try {
          result = f(item, { signal });
          if (result === SKIPPED) continue;
          result = Promise.resolve(result);
        } catch (e) {
          result = Promise.reject(e);
        }
        running++;
        result.then(after, () => ((isDone = true), after()));
        queue.push(result);
        if (wake) wake(), (wake = null);
        if (!isDone && (queue.length >= room || running >= most)) await new Promise(resolve => (resume = resolve));
      }
      queue.push(OVER);
    } catch (e) {
      const failed = Promise.reject(e);
      failed.then(after, () => ((isDone = true), after()));
      queue.push(failed);
    } finally {
      isDone = true;
      if (wake) wake(), (wake = null);
    }
  })();
  try {
    for (;;) {
      while (queue.length > 0) {
        const value = await queue[0];
        if (value === OVER) return;
        if (signal.aborted) throw $$abortError(signal.reason);
        if (value !== SKIPPED) yield value;
        queue.shift();
        mayGoOn();
      }
      await new Promise(resolve => (wake = resolve));
    }
  } finally {
    isDone = true;
    if (resume) resume(), (resume = null);
  }
}

function mustBeFunction(f) {
  if (typeof f !== "function") $$mustBe("fn", "of type function or an instance of AsyncFunction", f);
}

function countOf(n) {
  const count = Number(n);
  if (count < 0) $$isOutOfRange("number", ">= 0", count);
  return count || 0;
}

const kept = (source, f, options) => (mustBeFunction(f), mapped(source, async (x, more) => ((await f(x, more)) ? x : SKIPPED), options));
const operators = {
  drop(n) {
    let left = countOf(n);
    return Readable.from((async function* (source) { for await (const x of source) if (left-- <= 0) yield x; })(this));
  },
  filter(f, options) {
    return Readable.from(kept(this, f, options));
  },
  flatMap(f, options) {
    mustBeFunction(f);
    return Readable.from((async function* (source) { for await (const x of mapped(source, f, options)) yield* x; })(this));
  },
  map(f, options) {
    mustBeFunction(f);
    return Readable.from(mapped(this, f, options));
  },
  take(n) {
    let left = countOf(n);
    return Readable.from((async function* (source) { for await (const x of source) { if (left-- > 0) yield x; if (left <= 0) return; } })(this));
  },
  async every(f, options) {
    mustBeFunction(f);
    return !(await this.some(async (...args) => !(await f(...args)), options));
  },
  async forEach(f, options) {
    mustBeFunction(f);
    for await (const unused of mapped(this, async (x, more) => (await f(x, more), SKIPPED), options));
  },
  async reduce(f, ...rest) {
    let [first, options] = rest, hasBegun = rest.length > 0;
    for await (const x of this) {
      first = hasBegun ? await f(first, x, { signal: options?.signal }) : x;
      hasBegun = true;
    }
    if (!hasBegun) throw $$coded("TypeError", "ERR_MISSING_ARGS", "Reduce of an empty stream requires an initial value");
    return first;
  },
  async toArray() {
    const all = [];
    for await (const x of this) all.push(x);
    return all;
  },
  async some(f, options) {
    for await (const unused of kept(this, f, options)) return true;
    return false;
  },
  async find(f, options) {
    for await (const x of kept(this, f, options)) return x;
  },
};
for (const name of Object.keys(operators)) Object.defineProperty(R, name, { value: operators[name], writable: true, configurable: true });

// ── writing ──

function beginWriting(stream, options, isDuplex) {
  const objectMode = !!(options?.objectMode || (isDuplex && options?.writableObjectMode)), defaultEncoding = options?.defaultEncoding ?? "utf8";
  if (!Buffer.isEncoding(defaultEncoding)) throw $$coded("TypeError", "ERR_UNKNOWN_ENCODING", "Unknown encoding: " + defaultEncoding);
  stream._writableState = {
    __proto__: WRITING,
    objectMode, highWaterMark: markFor(options, "writableHighWaterMark", isDuplex, objectMode), finalCalled: false, needDrain: false, ending: false, ended: false, finished: false, destroyed: false,
    decodeStrings: options?.decodeStrings !== false, defaultEncoding, length: 0, writing: false, corked: 0, sync: true, bufferProcessing: false, onwrite: e => written(stream, e), writecb: null,
    writelen: 0, expectsCallback: false, tick: null, isTickPending: false, buffered: [], pendingcb: 0, constructed: true, prefinished: false, errorEmitted: false, emitClose: options?.emitClose !== false,
    autoDestroy: options?.autoDestroy !== false, errored: null, closed: false, closeEmitted: false, writable: undefined, afterConstruct: undefined, [kOnFinished]: [],
  };
}

function takeMethods(stream, options) {
  if (typeof options?.write === "function") stream._write = options.write;
  if (typeof options?.writev === "function") stream._writev = options.writev;
  if (typeof options?.destroy === "function") stream._destroy = options.destroy;
  if (typeof options?.final === "function") stream._final = options.final;
  if (typeof options?.construct === "function") stream._construct = options.construct;
  if (options?.signal) addAbortSignal(options.signal, stream);
}

function afterConstructing(stream) {
  const s = stream._writableState;
  if (!s.writing) clearBuffer(stream, s);
  if (s.ending) finishMaybe(stream, s);
}

export function Writable(options) {
  if (!(this instanceof Writable)) return new Writable(options);
  this._events ??= { close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined };
  beginWriting(this, options, false);
  takeMethods(this, options);
  Stream.call(this, options);
  construct(this, () => afterConstructing(this));
}
below(Writable, Stream);
const W = Writable.prototype;

Object.defineProperty(Writable, Symbol.hasInstance, {
  value(x) {
    return this.prototype.isPrototypeOf(x) || (this === Writable && Duplex.prototype.isPrototypeOf(x));
  },
});

function tellFinished(s, e) {
  for (const done of s[kOnFinished].splice(0)) done(e);
}

function failBuffered(s) {
  if (s.writing) return;
  for (const { chunk, callback } of s.buffered.splice(0)) {
    s.length -= s.objectMode ? 1 : chunk.length;
    callback(s.errored ?? isDestroyedFor("write"));
  }
  tellFinished(s, s.errored ?? isDestroyedFor("end"));
}

function needsFinish(s) {
  return s.ending && s.constructed && !s.destroyed && !s.finished && !s.writing && !s.errorEmitted && !s.closeEmitted && !s.errored && s.buffered.length === 0 && s.length === 0;
}

function finish(stream, s) {
  s.pendingcb--;
  s.finished = true;
  tellFinished(s, null);
  stream.emit("finish");
  const r = stream._readableState;
  if (s.autoDestroy && (!r || (r.autoDestroy && (r.endEmitted || r.readable === false)))) stream.destroy();
}

function prefinish(stream, s) {
  if (s.prefinished || s.finalCalled) return;
  if (typeof stream._final !== "function" || s.destroyed) {
    s.finalCalled = s.prefinished = true;
    return void stream.emit("prefinish");
  }
  const after = e => {
    if (s.prefinished) return errorOrDestroy(stream, e ?? isRepeated());
    s.pendingcb--;
    if (e) {
      tellFinished(s, e);
      errorOrDestroy(stream, e, s.sync);
    } else if (needsFinish(s)) {
      s.prefinished = true;
      stream.emit("prefinish");
      s.pendingcb++;
      process.nextTick(finish, stream, s);
    }
  };
  s.finalCalled = s.sync = true;
  s.pendingcb++;
  try {
    stream._final(after);
  } catch (e) {
    after(e);
  }
  s.sync = false;
}

function finishMaybe(stream, s, isSync) {
  if (!needsFinish(s)) return;
  prefinish(stream, s);
  if (s.pendingcb !== 0) return;
  if (isSync) {
    s.pendingcb++;
    process.nextTick(() => (needsFinish(s) ? finish(stream, s) : s.pendingcb--));
  } else if (needsFinish(s)) {
    s.pendingcb++;
    finish(stream, s);
  }
}

function afterWrite(stream, s, count, done) {
  s.isTickPending = false;
  if (s.needDrain && !s.ending && !s.destroyed && s.length === 0) {
    s.needDrain = false;
    stream.emit("drain");
  }
  while (count-- > 0) {
    s.pendingcb--;
    done(null);
  }
  if (s.destroyed) failBuffered(s);
  if (s.ending) finishMaybe(stream, s, true);
}

function written(stream, e) {
  const s = stream._writableState, isSync = s.sync, done = s.writecb ?? nothing;
  if (!s.expectsCallback) return errorOrDestroy(stream, isRepeated());
  s.writecb = null;
  s.writing = s.expectsCallback = false;
  s.length -= s.writelen;
  s.writelen = 0;
  if (e) {
    const fail = () => {
      s.pendingcb--;
      done(e);
      failBuffered(s);
      errorOrDestroy(stream, e);
    };
    noteError(stream, e);
    return isSync ? process.nextTick(fail) : fail();
  }
  if (s.buffered.length > 0) clearBuffer(stream, s);
  if (!isSync) return afterWrite(stream, s, 1, done);
  const needsTick = (s.needDrain && s.length === 0) || s.destroyed || done !== nothing;
  if (done === nothing) {
    if (!s.isTickPending && needsTick) return (s.isTickPending = true), process.nextTick(afterWrite, stream, s, 1, done);
    s.pendingcb--;
    if (s.ending) finishMaybe(stream, s, true);
  } else if (s.tick?.done === done) {
    s.tick.count++;
  } else {
    const tick = (s.tick = { count: 1, done });
    s.isTickPending = true;
    process.nextTick(() => ((s.tick = null), afterWrite(stream, s, tick.count, done)));
  }
}

function writeNow(stream, s, isMany, length, chunk, encoding, done) {
  s.writelen = length;
  s.writecb = done === nothing ? null : done;
  s.writing = s.sync = s.expectsCallback = true;
  if (s.destroyed) s.onwrite(isDestroyedFor("write"));
  else if (isMany) stream._writev(chunk, s.onwrite);
  else stream._write(chunk, encoding, s.onwrite);
  s.sync = false;
}

function clearBuffer(stream, s) {
  if (s.destroyed || s.bufferProcessing || s.corked > 0 || !s.constructed || s.buffered.length === 0) return;
  s.bufferProcessing = true;
  if (s.buffered.length > 1 && stream._writev) {
    const all = s.buffered.splice(0);
    s.pendingcb -= all.length - 1;
    writeNow(stream, s, true, s.length, all, "", all.every(it => it.callback === nothing) ? nothing : e => all.forEach(it => it.callback(e)));
  } else {
    do {
      const { chunk, encoding, callback } = s.buffered.shift();
      writeNow(stream, s, false, s.objectMode ? 1 : chunk.length, chunk, encoding, callback);
    } while (s.buffered.length > 0 && !s.writing);
  }
  s.bufferProcessing = false;
}

function put(stream, chunk, encoding, done) {
  const s = stream._writableState;
  if (typeof done !== "function") done = nothing;
  if (chunk === null) throw isNull();
  if (!s.objectMode) {
    if (!encoding) encoding = s.defaultEncoding;
    else if (encoding !== "buffer" && !Buffer.isEncoding(encoding)) throw $$coded("TypeError", "ERR_UNKNOWN_ENCODING", "Unknown encoding: " + encoding);
    if (typeof chunk === "string") {
      if (encoding === "buffer") throw $$coded("TypeError", "ERR_UNKNOWN_ENCODING", "Unknown encoding: " + encoding);
      if (s.decodeStrings) (chunk = Buffer.from(chunk, encoding)), (encoding = "buffer");
    } else if (chunk instanceof Buffer) encoding = "buffer";
    else if (ArrayBuffer.isView(chunk)) (chunk = asBuffer(chunk)), (encoding = "buffer");
    else throw notAChunk(chunk);
  }
  const e = s.ending ? failure("ERR_STREAM_WRITE_AFTER_END", "write after end") : s.destroyed ? isDestroyedFor("write") : null;
  if (e) {
    process.nextTick(done, e);
    errorOrDestroy(stream, e, true);
    return e;
  }
  const length = s.objectMode ? 1 : chunk.length;
  s.pendingcb++;
  s.length += length;
  if (s.writing || s.errored || s.corked > 0 || !s.constructed) s.buffered.push({ chunk, encoding, callback: done });
  else writeNow(stream, s, false, length, chunk, encoding, done);
  const hasRoom = s.length < s.highWaterMark || s.length === 0;
  if (!hasRoom) s.needDrain = true;
  return hasRoom && !s.destroyed && !s.errored;
}

W.pipe = function () {
  errorOrDestroy(this, failure("ERR_STREAM_CANNOT_PIPE", "Cannot pipe, not readable"));
};
W.write = function (chunk, encoding, done) {
  if (typeof encoding === "function") (done = encoding), (encoding = null);
  return put(this, chunk, encoding, done) === true;
};
W.cork = function () {
  this._writableState.corked++;
};
W.uncork = function () {
  const s = this._writableState;
  if (s.corked === 0) return;
  s.corked--;
  if (!s.writing) clearBuffer(this, s);
};
W.setDefaultEncoding = function setDefaultEncoding(encoding) {
  if (typeof encoding === "string") encoding = encoding.toLowerCase();
  if (!Buffer.isEncoding(encoding)) throw $$coded("TypeError", "ERR_UNKNOWN_ENCODING", "Unknown encoding: " + encoding);
  this._writableState.defaultEncoding = encoding;
  return this;
};
W._write = function (chunk, encoding, done) {
  if (!this._writev) throw isMissing("_write()");
  this._writev([{ chunk, encoding }], done);
};
W._writev = null;
W.end = function (chunk, encoding, done) {
  const s = this._writableState;
  if (typeof chunk === "function") (done = chunk), (chunk = encoding = null);
  else if (typeof encoding === "function") (done = encoding), (encoding = null);
  const result = chunk == null ? undefined : put(this, chunk, encoding);
  let e = result instanceof Error ? result : undefined;
  if (s.corked > 0) (s.corked = 1), this.uncork();
  if (e) {
  } else if (!s.ending && !s.errored) {
    s.ending = true;
    finishMaybe(this, s, true);
    s.ended = true;
  } else if (s.finished) e = failure("ERR_STREAM_ALREADY_FINISHED", "Cannot call end after a stream was finished");
  else if (s.destroyed) e = isDestroyedFor("end");
  if (typeof done !== "function") return this;
  if (e || s.errored) process.nextTick(done, e ?? s.errored);
  else if (s.finished) process.nextTick(done);
  else s[kOnFinished].push(done);
  return this;
};

const ofWritables = {
  writable: {
    get() {
      const s = this._writableState;
      return !!s && s.writable !== false && !s.ending && !s.ended && !s.destroyed && !s.errored;
    },
    set(is) {
      if (this._writableState) this._writableState.writable = !!is;
    },
  },
  writableFinished() {
    return this._writableState?.finished ?? false;
  },
  writableObjectMode() {
    return this._writableState?.objectMode ?? false;
  },
  writableBuffer() {
    return this._writableState?.buffered.slice();
  },
  writableEnded() {
    return this._writableState?.ending ?? false;
  },
  writableNeedDrain() {
    const s = this._writableState;
    return !!s && s.needDrain && !s.destroyed && !s.ending;
  },
  writableHighWaterMark() {
    return this._writableState?.highWaterMark;
  },
  writableCorked() {
    return this._writableState?.corked ?? 0;
  },
  writableLength() {
    return this._writableState?.length;
  },
};
getters(W, ofWritables);
getters(W, {
  closed() {
    return this._writableState?.closed ?? false;
  },
  destroyed: {
    get() {
      return this._writableState?.destroyed ?? false;
    },
    set(is) {
      if (this._writableState) this._writableState.destroyed = is;
    },
  },
  errored() {
    return this._writableState?.errored ?? null;
  },
  writableAborted() {
    const s = this._writableState;
    return !!(s.writable !== false && (s.destroyed || s.errored) && !s.finished);
  },
});
W.destroy = function (e, done) {
  const s = this._writableState;
  if (!s.destroyed && (s.buffered.length > 0 || s[kOnFinished].length > 0)) process.nextTick(failBuffered, s);
  return destroyStream.call(this, e, done);
};
W._undestroy = undestroy;
W._destroy = (e, done) => done(e);
W[EventEmitter.captureRejectionSymbol] = R[EventEmitter.captureRejectionSymbol];
W[Symbol.asyncDispose] = asyncDispose(stream => stream.writableFinished, "AbortError");

// ── both ──

export function Duplex(options) {
  if (!(this instanceof Duplex)) return new Duplex(options);
  this._events ??= { close: undefined, error: undefined, prefinish: undefined, finish: undefined, drain: undefined, data: undefined, end: undefined, readable: undefined };
  beginReading(this, options, true);
  beginWriting(this, options, true);
  this.allowHalfOpen = options?.allowHalfOpen !== false;
  if (options?.readable === false) Object.assign(this._readableState, { readable: false, ended: true, endEmitted: true });
  if (options?.writable === false) Object.assign(this._writableState, { writable: false, ending: true, ended: true, finished: true });
  if (typeof options?.read === "function") this._read = options.read;
  takeMethods(this, options);
  Stream.call(this, options);
  construct(this, () => (this._readableState.needReadable && maybeReadMore(this, this._readableState), afterConstructing(this)));
}
below(Duplex, Readable);
for (const name of ["destroy", "write", "cork", "uncork", "setDefaultEncoding", "_write", "_writev", "end"]) Duplex.prototype[name] = W[name];
getters(Duplex.prototype, ofWritables);
getters(Duplex.prototype, {
  destroyed: {
    get() {
      return !!this._readableState && !!this._writableState && this._readableState.destroyed && this._writableState.destroyed;
    },
    set(is) {
      mark(this, "destroyed", is);
    },
  },
});

function flush(done) {
  const end = (e, last) => {
    if (e) return done ? done(e) : this.destroy(e);
    if (last != null) this.push(last);
    this.push(null);
    done?.();
  };
  if (typeof this._flush === "function" && !this.destroyed) this._flush(end);
  else end();
}

export function Transform(options) {
  if (!(this instanceof Transform)) return new Transform(options);
  if ((options?.highWaterMark ?? options?.readableHighWaterMark) === 0) options = { ...options, highWaterMark: null, readableHighWaterMark: 0, writableHighWaterMark: options.writableHighWaterMark || 0 };
  Duplex.call(this, options);
  this._readableState.sync = false;
  this[kCallback] = null;
  if (typeof options?.transform === "function") this._transform = options.transform;
  if (typeof options?.flush === "function") this._flush = options.flush;
  this.on("prefinish", function prefinish() {
    if (this._final !== flush) flush.call(this);
  });
}
below(Transform, Duplex);
Transform.prototype._final = flush;
Transform.prototype._transform = function () {
  throw isMissing("_transform()");
};
Transform.prototype._write = function (chunk, encoding, done) {
  const { _readableState: r, _writableState: w } = this, before = r.length;
  this._transform(chunk, encoding, (e, made) => {
    if (e) return done(e);
    if (made != null) this.push(made);
    if (r.ended) process.nextTick(done);
    else if (w.ended || before === r.length || r.length < r.highWaterMark) done();
    else this[kCallback] = done;
  });
};
Transform.prototype._read = function () {
  const done = this[kCallback];
  this[kCallback] = null;
  done?.();
};

export function PassThrough(options) {
  if (!(this instanceof PassThrough)) return new PassThrough(options);
  Transform.call(this, options);
}
below(PassThrough, Transform);
PassThrough.prototype._transform = (chunk, encoding, done) => done(null, chunk);

// ── pipelines ──

function isIterable(x) {
  return x != null && (typeof x[Symbol.asyncIterator] === "function" || typeof x[Symbol.iterator] === "function");
}

function notAResult(wanted, name, x) {
  return $$coded("TypeError", "ERR_INVALID_RETURN_VALUE", `Expected ${wanted} to be returned from the "${name}" function but got ${x?.constructor?.name ? "an instance of " + x.constructor.name : "type " + typeof x}.`);
}

async function pump(source, to, finish, ends) {
  let error, wake = null;
  const resume = e => {
    if (e) error = e;
    const waiting = wake;
    wake = null;
    waiting?.();
  };
  const wait = () => new Promise((resolve, reject) => (error ? reject(error) : (wake = () => (error ? reject(error) : resolve()))));
  to.on("drain", resume);
  const cleanup = finished(to, { readable: false }, resume);
  try {
    if (to.writableNeedDrain) await wait();
    for await (const chunk of source) if (!to.write(chunk)) await wait();
    if (ends) {
      to.end();
      await wait();
    }
    finish();
  } catch (e) {
    finish(e);
  } finally {
    cleanup();
    to.off("drain", resume);
  }
}

function pipeInto(from, to, finish, fail, ends) {
  let hasEnded = false;
  to.on("close", () => void (hasEnded || fail(isEarly())));
  from.pipe(to, { end: false });
  const end = () => ((hasEnded = true), to.end());
  if (!ends) finish();
  else if (hasGivenAll(from)) process.nextTick(end);
  else from.once("end", end);
  finished(from, { readable: true, writable: false }, e => {
    const r = from._readableState;
    if (e?.code === "ERR_STREAM_PREMATURE_CLOSE" && r?.ended && !r.errored && !r.errorEmitted) from.once("end", finish).once("error", finish);
    else finish(e);
  });
  return finished(to, { readable: false, writable: true }, finish);
}

function pipelineOf(stages, done, options) {
  if (stages.length === 1 && Array.isArray(stages[0])) stages = stages[0];
  if (stages.length < 2) throw $$coded("TypeError", "ERR_MISSING_ARGS", 'The "streams" argument must be specified');
  const controller = new AbortController(), { signal } = controller, outer = options?.signal, destroyers = [], cleanups = [];
  let error, value, pending = 0, last;
  const settle = (e, isFinal) => {
    if (e && (!error || error.code === "ERR_STREAM_PREMATURE_CLOSE" || error.name === "AbortError")) error = e;
    if (!error && !isFinal) return;
    while (destroyers.length > 0) destroyers.shift()(error);
    outer?.removeEventListener("abort", abort);
    controller.abort();
    if (!isFinal) return;
    if (!error) for (const each of cleanups) each();
    process.nextTick(done, error, value);
  };
  const abort = () => settle($$abortError(outer.reason), false), finish = e => settle(e, --pending === 0), fail = e => settle(e, false);
  const watch = (stream, reads, writes) => {
    let isOver = false;
    stream.on("close", () => (isOver = true));
    const cleanup = finished(stream, { readable: reads, writable: writes }, e => (isOver = !e));
    destroyers.push(e => void (isOver || ((isOver = true), destroy(stream, e || isDestroyedFor("pipe")))));
    return cleanup;
  };
  const iterable = x => (readsFrom(x) && !isIterable(x) ? chunksOf(x) : x);
  if (outer?.aborted) queueMicrotask(abort);
  else outer?.addEventListener("abort", abort, { once: true });
  stages.forEach((stage, i) => {
    const reads = i < stages.length - 1, ends = reads || options?.end !== false;
    if (isStream(stage)) {
      if (stages[i + 1]?.closed || stages[i + 1]?.destroyed) throw failure("ERR_STREAM_UNABLE_TO_PIPE", "Cannot pipe to a closed or destroyed stream");
      const cleanup = ends ? watch(stage, reads, i > 0) : nothing, onerror = e => void (e && e.name !== "AbortError" && e.code !== "ERR_STREAM_PREMATURE_CLOSE" && fail(e));
      stage.on("error", onerror);
      if (!reads && isReadable(stage)) cleanups.push(cleanup, () => stage.removeListener("error", onerror));
    }
    if (i === 0) {
      last = typeof stage === "function" ? stage({ signal }) : stage;
      if (typeof stage === "function" && !isIterable(last)) throw notAResult("Iterable, AsyncIterable or Stream", "source", last);
    } else if (typeof stage === "function") {
      last = stage(iterable(last), { signal });
      if (reads && typeof last?.[Symbol.asyncIterator] !== "function") throw notAResult("AsyncIterable", `transform[${i - 1}]`, last);
      if (reads) return;
      const out = new PassThrough({ objectMode: true });
      pending++;
      if (typeof last?.then === "function") {
        last.then(
          result => {
            value = result;
            if (result != null) out.write(result);
            if (ends) out.end();
            process.nextTick(finish);
          },
          e => (out.destroy(e), process.nextTick(finish, e)),
        );
      } else if (typeof last?.[Symbol.asyncIterator] === "function") pump(last, out, finish, ends);
      else throw notAResult("AsyncIterable or Promise", "destination", last);
      cleanups.push(watch((last = out), false, true));
    } else {
      $$check(isStream(stage));
      if (isStream(last)) {
        pending += 2;
        const cleanup = pipeInto(last, stage, finish, fail, ends);
        if (!reads && isReadable(stage)) cleanups.push(cleanup);
      } else {
        $$check(isIterable(last));
        pending++;
        pump(last, stage, finish, ends);
      }
      last = stage;
    }
  });
  if (signal.aborted || outer?.aborted) process.nextTick(abort);
  return last;
}

export function pipeline(...stages) {
  const done = stages.pop();
  if (typeof done !== "function") $$mustBe("streams[stream.length - 1]", "of type function", done);
  return pipelineOf(stages, onlyOnce(done));
}

class Duplexify extends Duplex {}

function around(input, output, whole) {
  let ondrain, onfinish, onclose, onreadable;
  const made = new (whole ? Duplex : Duplexify)({ writableObjectMode: !!input?.writableObjectMode, readableObjectMode: !!output?.readableObjectMode, writable: !!input, readable: !!output });
  if (input) {
    made._write = (chunk, encoding, done) => void (input.write(chunk, encoding) ? done() : (ondrain = done));
    made._final = done => void (input.end(), (onfinish = done));
    input.on("drain", () => {
      const done = ondrain;
      ondrain = null;
      done?.();
    });
    finished(whole ? (output ?? input) : input, whole ? {} : { readable: false }, () => {
      const done = onfinish;
      onfinish = null;
      done?.();
    });
  }
  if (output) {
    output.on("readable", () => {
      const more = onreadable;
      onreadable = null;
      more?.();
    });
    output.on("end", () => made.push(null));
    made._read = () => {
      for (;;) {
        const chunk = output.read();
        if (chunk === null) return void (onreadable = made._read);
        if (!made.push(chunk)) return;
      }
    };
  }
  made._destroy = (e, done) => {
    if (!e && onclose !== null) e = $$abortError(undefined);
    onreadable = ondrain = onfinish = null;
    if (onclose === null) return done(e);
    onclose = done;
    destroy(output ?? input, e);
    if (input && output && !whole) destroy(input, e);
  };
  const over = e => {
    const done = onclose;
    onclose = null;
    if (done) done(e);
    else if (e) made.destroy(e);
  };
  if (whole) whole(over);
  else for (const side of [input, output]) if (side) finished(side, e => void ((e || side === (output ?? input)) && over(e)));
  return made;
}

Duplex.from = function from(source) {
  if (source instanceof Duplex) return source;
  if (isStream(source)) return around(writesTo(source) ? source : null, readsFrom(source) ? source : null);
  if (typeof source === "function") {
    const input = new PassThrough({ objectMode: true }), result = source(input, { signal: new AbortController().signal });
    if (isIterable(result)) return around(input, Readable.from(result));
    const made = new Duplexify({ objectMode: true, readable: false, write: (chunk, encoding, done) => void input.write(chunk, done), final: done => void (input.end(), result.then(() => done(), done)) });
    result.then(undefined, e => made.destroy(e));
    return made;
  }
  if (isIterable(source)) return around(null, Readable.from(source));
  $$check(typeof source?.readable === "object" || typeof source?.writable === "object");
  return around(source.writable, source.readable);
};

export function compose(...stages) {
  if (stages.length === 1) return Duplex.from(stages[0]);
  if (typeof stages[0] === "function") stages[0] = Duplex.from(stages[0]);
  if (typeof stages.at(-1) === "function") stages.push(Duplex.from(stages.pop()));
  return around(isWritable(stages[0]) ? stages[0] : null, isReadable(stages.at(-1)) ? stages.at(-1) : null, over => pipeline(stages, over));
}

export const promises = {
  pipeline(...stages) {
    return new Promise((resolve, reject) => {
      const last = stages.at(-1), options = last && typeof last === "object" && !isStream(last) && !isIterable(last) ? stages.pop() : undefined;
      pipelineOf(stages, (e, value) => (e ? reject(e) : resolve(value)), options);
    });
  },
  finished(stream, options) {
    return new Promise((resolve, reject) => {
      const cleanup = finished(stream, options, e => {
        if (options?.cleanup) cleanup();
        if (e) reject(e);
        else resolve();
      });
    });
  },
};

Object.assign(Stream, { isDestroyed, isDisturbed, isErrored, isReadable, isWritable, Readable, Writable, Duplex, Transform, PassThrough, pipeline, addAbortSignal, finished, destroy, compose });
Object.assign(Stream, { setDefaultHighWaterMark, getDefaultHighWaterMark, promises, Stream });
export default Stream;

$$lacks(Stream, "_isArrayBufferView _isUint8Array _uint8ArrayToBuffer duplexPair eos");
$$lacks(Readable, "ReadableState _fromList fromWeb toWeb");
$$lacks(Writable, "WritableState fromWeb toWeb");
$$lacks(Duplex, "fromWeb toWeb");
$$unordered(Writable.prototype);
$$unordered(Duplex.prototype);
