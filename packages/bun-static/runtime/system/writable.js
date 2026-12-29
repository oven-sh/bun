// WritableStream, TransformStream and pipes, by the steps of the standard.
// Spelled: (Writable|Transform|coder)Stream|QueuingStrategy

const {
  nothing,
  constructInEngine,
  callInEngine,
  withOwnProperties,
  readInEngine,
  asInterface,
  asBareInterface,
  addInterfaceTest,
  invalidState,
  isDictionary,
  inspectsAs,
  encodeText,
  IN_ENGINE,
} = require("./interfaces");
const {
  OPEN,
  CLOSED,
  ERRORED,
  DONE,
  upon,
  react,
  Deferred,
  promiseOf,
  samePromise,
  algorithm,
  areCallbacks,
  strategyOf,
  refusal,
  linked,
} = require("./readable");
const { Outcome, Queue, Source, Lock, streamOf, openFeed } = require("./readable");

const ERRORING = 3;
const END = {};
/** The state of a stream and of its controller. */
class Sink {
  state = OPEN;
  error;
  pen;
  queue = new Queue();
  ending = new Outcome();
  #aborter;
  writes = [];
  closing;
  aborting;
  /** The write or the close that the sink is working on. */
  current;
  hasStarted = false;
  onErroringInWrite;
  /** See streamMirrors.js. */
  mirror;
  /** The engine has the stream, and only that writes to this. */
  hasMoved = false;
  constructor(write, close, abort, { limit, size }) {
    [this.onWrite, this.onClose, this.onAbort, this.limit, this.size] = [write, close, abort, limit, size];
    this.isFull = limit <= 0;
  }
  start(result) {
    react(
      promiseOf(result),
      () => ((this.hasStarted = true), this.mirror?.start(), this.#advance()),
      error => ((this.hasStarted = true), this.mirror?.start(), this.#rejected(error)),
    );
    return this;
  }
  get aborter() {
    return (this.#aborter ??= new AbortController());
  }
  hasEnded() {
    return this.state === CLOSED || this.state === ERRORED;
  }
  #forget() {
    this.onWrite = this.onClose = this.onAbort = this.size = undefined;
  }
  #weigh() {
    if (this.closing || this.state !== OPEN || this.isFull === (this.isFull = this.limit - this.queue.total <= 0))
      return;
    if (this.pen) this.pen.ready = this.isFull ? new Outcome() : this.pen.ready.settle();
  }
  #advance() {
    this.mirror?.catchUp();
    if (!this.hasStarted || this.current) return;
    if (this.state === ERRORING) return this.#finishErroring();
    if (!this.queue.items.length) return;
    const chunk = this.queue.items[0];
    this.current = chunk === END ? (this.queue.take(), this.closing) : this.writes.shift();
    react(chunk === END ? this.onClose() : this.onWrite(chunk), this.#succeed, this.#failCurrent);
  }
  #succeed = () => {
    const request = this.current;
    (request.resolve(), (this.current = undefined));
    if (request !== this.closing) return (this.queue.take(), this.#weigh(), this.#advance());
    (this.aborting?.resolve(), this.#forget());
    [this.state, this.error, this.closing, this.aborting] = [CLOSED];
    (this.pen?.closed.settle(), this.ending.settle());
  };
  #failCurrent = error => {
    const request = this.current;
    (request.reject(error), (this.current = undefined));
    if (request === this.closing) (this.aborting?.reject(error), (this.closing = this.aborting = undefined));
    this.#rejected(error);
  };
  #rejected(error) {
    this.state === OPEN ? this.fail(error) : this.#finishErroring();
  }
  fail(error) {
    this.mirror?.catchUp();
    if (this.state !== OPEN) return;
    [this.state, this.error] = [ERRORING, error];
    if (this.hasMoved) this.mirror.fail(error);
    if (this.pen) this.pen.ready = this.pen.ready.settle(() => error);
    if (this.current && this.current !== this.closing) this.onErroringInWrite?.();
    this.#advance();
  }
  #finishErroring() {
    const { error, aborting, onAbort } = this;
    [this.state, this.aborting] = [ERRORED];
    (this.ending.settle(() => error), this.queue.clear(), this.#forget());
    for (const request of this.writes.splice(0)) request.reject(error);
    const finish = () => {
      (this.closing?.reject(error), (this.closing = undefined));
      if (this.pen?.closed.isPending) this.pen.closed.settle(() => error);
    };
    if (!aborting?.isFirst) return (aborting?.reject(error), finish());
    upon(
      onAbort(error),
      () => (aborting.resolve(), finish()),
      failure => (aborting.reject(failure), finish()),
    );
  }
  abort(reason) {
    return $prelude.despiteTimeout(
      () => this.hasEnded() || $prelude.abortDespiteTimeout(this.aborter, reason, false),
      () => this.finishAbort(reason),
    );
  }
  finishAbort(reason) {
    if (this.hasEnded()) return Promise.resolve();
    const { promise } = (this.aborting ??= { ...Promise.withResolvers(), isFirst: this.state === OPEN });
    return (this.fail(reason), promise);
  }
  close() {
    if (this.closing) return refusal("Cannot close a WritableStream that is already closing");
    if (this.hasEnded()) return refusal("Cannot close a WritableStream that is closed or errored");
    const { promise } = (this.closing = new Deferred());
    if (this.isFull && this.state === OPEN) this.pen?.ready.settle();
    return (this.queue.add(END, 0), this.#advance(), promise);
  }
  /** The request has "resolve" and "reject". Returns its promise. */
  write(chunk, request = new Deferred()) {
    const { pen, size } = this;
    let weight = 1;
    try {
      if (size && this.state === OPEN && !this.closing) weight = +size(chunk);
    } catch (error) {
      this.fail(error);
    }
    if (pen !== this.pen)
      request.reject(
        new TypeError("This WritableStreamDefaultWriter was released while the queuing strategy's size() was running"),
      );
    else if (this.state !== ERRORED && (this.closing || this.state === CLOSED))
      request.reject(new TypeError("Cannot write to a WritableStream that is closing or closed"));
    else this.state === OPEN ? this.#add(chunk, weight, request) : request.reject(this.error);
    return request.promise;
  }
  #add(chunk, weight, request) {
    this.writes.push(request);
    try {
      (this.queue.checkGrowth(), this.queue.add(chunk, weight));
    } catch (error) {
      return this.fail(error);
    }
    (this.#weigh(), this.#advance());
  }
}
/** The state of a writer. */
class Pen {
  ready = new Outcome();
  closed = new Outcome();
  constructor(sink) {
    if (sink.pen) throw invalidState("WritableStream is locked");
    (this.sink = sink).pen = this;
    const { state, error } = sink;
    const makeError = state >= ERRORED && (() => error);
    if (state !== OPEN || sink.closing || !sink.isFull) this.ready.settle(makeError);
    if (sink.hasEnded()) this.closed.settle(makeError);
  }
  release() {
    const { sink } = this;
    if (!sink) return;
    let error;
    const makeError = () => (error ??= invalidState("Writer has been released"));
    [this.ready, this.closed] = [this.ready.settle(makeError), this.closed.settle(makeError)];
    this.sink = sink.pen = undefined;
    sink.mirror?.takeQueue();
  }
}

/** The request for a write of a pipe. */
class PipedWrite {
  isPending = true;
  /** What a pipe that is ending does next. */
  onEnd;
  #isDeferred;
  promise;
  /** Bun has a second promise for a write that it defers, which takes a job more. */
  constructor(isDeferred) {
    this.#isDeferred = isDeferred;
  }
  resolve() {
    if (this.#isDeferred) return ((this.#isDeferred = false), react(DONE, () => this.resolve()));
    this.isPending = false;
    if (this.onEnd) react(DONE, this.onEnd);
  }
  reject() {
    this.resolve();
  }
}
/** As JSStreamPipeToOperation.cpp, job for job. Undefined if the engine has the destination, or has to word an error. */
function pipe(source, destination, options, throwsAtOnce) {
  const sink = $writableStateOf(destination, !source.isLocked);
  if (!sink || !isDictionary(options)) return;
  const { preventAbort, preventCancel, preventClose, signal } = options ?? {};
  if (signal !== undefined && !(signal instanceof AbortSignal)) return;
  if (source.hasMoved || sink.hasMoved) return;
  if (source.isLocked || sink.pen)
    throw invalidState(`The ${source.isLocked ? "Readable" : "Writable"}Stream is locked`);
  try {
    if (source.feed) openFeed(source);
  } catch (error) {
    // The stream has it too.
    if (throwsAtOnce) throw error;
  }
  const isAborted = signal?.aborted;
  const [lock, pen, result] = [new Lock(source), new Pen(sink), Promise.withResolvers()];
  source.isDisturbed = true;
  let [isEnding, isReading, latestWrite] = [false, false, undefined];
  function finish(...errors) {
    (pen.release(), lock.release(), signal?.removeEventListener("abort", abort));
    errors.length ? result.reject(errors[0]) : result.resolve();
  }
  /** Each action is false, or returns a promise. */
  function end(actions, ...errors) {
    if (isEnding) return;
    isEnding = true;
    function act() {
      const promises = actions.filter(Boolean).map(action => action());
      let left = promises.length;
      if (!left) finish(...errors);
      for (const promise of promises) react(promise, () => --left || finish(...errors), finish);
    }
    const wait = () => (latestWrite?.isPending ? (latestWrite.onEnd = wait) : act());
    if (sink.state !== OPEN || sink.closing) act();
    else latestWrite?.isPending ? wait() : react(DONE, wait);
  }
  function abort() {
    const { reason } = signal;
    const abortSink = () => (sink.state === OPEN ? sink.abort(reason) : DONE);
    const cancelSource = () => (source.state === OPEN ? source.cancel(reason) : DONE);
    end([!preventAbort && abortSink, !preventCancel && cancelSource], reason);
  }
  if (isAborted) return (abort(), result.promise);
  signal?.addEventListener("abort", abort, { $kFollows: true });
  const sourceFailed = error => end([!preventAbort && (() => sink.abort(error))], error);
  const sinkFailed = error => end([!preventCancel && (() => source.cancel(error))], error);
  const close = () =>
    sink.closing || sink.state === CLOSED
      ? Promise.resolve()
      : sink.state === ERRORED
        ? Promise.reject(sink.error)
        : sink.close();
  const sourceClosed = () => end([!preventClose && close]);
  (react(lock.closed.promise, sourceClosed, sourceFailed), react(pen.closed.promise, undefined, sinkFailed));
  if (source.state === ERRORED) sourceFailed(source.error);
  else if (sink.state === ERRORED) sinkFailed(sink.error);
  else if (source.state === CLOSED) sourceClosed();
  else if (sink.closing || sink.state === CLOSED)
    sinkFailed(new TypeError("The destination WritableStream closed before all of the data could be piped to it"));
  const hasRoom = () => !isEnding && sink.state === OPEN && sink.limit > sink.queue.total;
  function write(chunk, request) {
    if (!pen.sink) return;
    sink.write(chunk, request);
    while (hasRoom() && !isReading && source.queue.items.length && !source.isOfBytes) {
      const next = source.takeChunk();
      if (!pen.sink) return;
      const other = new PipedWrite(false);
      (sink.write(next, other), (latestWrite = other));
    }
  }
  const request = {
    resolve({ value, done }) {
      isReading = false;
      if (done) return linked(sourceClosed);
      const deferred = (latestWrite = new PipedWrite(true));
      // Nothing would come between the two jobs.
      if (hasRoom() && !sink.isFull) return react(DONE, () => (write(value, deferred), step()));
      react(DONE, () => write(value, deferred));
      if (!isEnding) react(pen.ready.promise, step, nothing);
    },
    reject: error => linked(() => pen.sink && source.state === ERRORED && sourceFailed(error)),
  };
  function step() {
    if (isEnding || isReading || sink.state !== OPEN) return;
    if (hasRoom()) ((isReading = true), source.read(request));
    else react(pen.ready.promise, step, nothing);
  }
  return (step(), result.promise);
}

function makeRealStream() {
  const sink = $writableStateOf(this);
  const mirror = (sink.mirror = new (require("./streamMirrors").SinkMirror)(sink));
  return (mirror.takeQueue(), withOwnProperties(mirror.real, this, () => mirror.takeQueue()));
}
class WritableStream {
  #sink;
  constructor(given = {}, rules) {
    if (given instanceof Sink) return ((this.#sink = given), $prelude.crossesAs(this, makeRealStream));
    const strategy = $isObject(given) && strategyOf(rules, 1);
    const { abort, close, start, type, write } = strategy ? given : {};
    if (!strategy || type !== undefined || !areCallbacks(abort, close, start, write))
      return constructInEngine(WritableStream, new.target, [given, rules]);
    const onWrite = algorithm(write, given, samePromise);
    this.#sink = new Sink(
      chunk => onWrite(chunk, controller),
      algorithm(close, given, samePromise),
      algorithm(abort, given),
      strategy,
    );
    const controller = new WritableStreamDefaultController(this.#sink, this);
    $prelude.crossesAs(this, makeRealStream);
    this.#sink.start(start && Reflect.apply(start, given, [controller]));
  }
  get locked() {
    return !!this.#sink.pen;
  }
  abort(reason = undefined) {
    $prelude.stopIfTimedOut();
    return this.#sink.pen ? refusal("Cannot abort a locked WritableStream") : this.#sink.abort(reason);
  }
  close() {
    return this.#sink.pen ? refusal("Cannot close a locked WritableStream") : this.#sink.close();
  }
  getWriter() {
    return new WritableStreamDefaultWriter(this);
  }
  static {
    $hasWritableBrand = o => $isObject(o) && #sink in o;
    $writableStateOf = (o, isToLock) => {
      const sink = $isObject(o) && #sink in o ? o.#sink : undefined;
      return !sink?.hasMoved || (isToLock && sink.mirror.returnQueue()) ? sink : undefined;
    };
    asInterface(this, $writableStateOf);
    inspectsAs(
      this,
      o =>
        $writableStateOf(o) && {
          locked: o.locked,
          state: ["writable", "closed", "errored", "erroring"][o.#sink.state],
        },
    );
  }
}
class WritableStreamDefaultController {
  #sink;
  #stream;
  constructor(sink = undefined, stream) {
    if (!(sink instanceof Sink)) return constructInEngine(WritableStreamDefaultController, new.target, []);
    [this.#sink, this.#stream] = [sink, stream];
  }
  get signal() {
    return this.#sink.aborter.signal;
  }
  error(error = undefined) {
    this.#sink.fail(error);
  }
  static {
    asInterface(this, o => $isObject(o) && #sink in o);
    inspectsAs(this, o => $isObject(o) && #sink in o && { stream: o.#stream });
  }
}
const UNBOUND = "Writer is not bound to a WritableStream";
const WRITER = "WritableStreamDefaultWriter";
let penOf;
class WritableStreamDefaultWriter {
  #pen;
  #stream;
  constructor(stream) {
    const sink = $writableStateOf(stream, true);
    if (!sink) return constructInEngine(WritableStreamDefaultWriter, new.target, [stream]);
    [this.#pen, this.#stream] = [new Pen(sink), stream];
  }
  get closed() {
    return penOf(this)?.closed.promise ?? readInEngine(WRITER, "closed", this);
  }
  get desiredSize() {
    if (!penOf(this)) return readInEngine(WRITER, "desiredSize", this);
    const { sink } = this.#pen;
    if (!sink) throw invalidState(UNBOUND);
    return sink.state === OPEN ? sink.limit - sink.queue.total : sink.state === CLOSED ? 0 : null;
  }
  get ready() {
    return penOf(this)?.ready.promise ?? readInEngine(WRITER, "ready", this);
  }
  abort(reason = undefined) {
    if (!penOf(this)) return callInEngine(WRITER, "abort", this, [reason]);
    $prelude.stopIfTimedOut();
    return this.#pen.sink?.abort(reason) ?? refusal(UNBOUND);
  }
  close() {
    if (!penOf(this)) return callInEngine(WRITER, "close", this, []);
    return this.#pen.sink?.close() ?? refusal(UNBOUND);
  }
  releaseLock() {
    penOf(this) ? (this.#stream = this.#pen.release()) : callInEngine(WRITER, "releaseLock", this, []);
  }
  write(chunk = undefined) {
    if (!penOf(this)) return callInEngine(WRITER, "write", this, [chunk]);
    return this.#pen.sink?.write(chunk) ?? refusal(UNBOUND);
  }
  static {
    addInterfaceTest((penOf = o => ($isObject(o) && #pen in o ? o.#pen : undefined)));
    asBareInterface(this);
    inspectsAs(
      this,
      o =>
        $isObject(o) &&
        #pen in o && {
          stream: o.#stream,
          close: o.closed,
          ready: o.ready,
          desiredSize: o.#stream ? o.desiredSize : null,
        },
    );
  }
}

class Transformer {
  /** While the readable side has enough. */
  blocked = new Deferred();
  pulled;
  stream;
  constructor(given, { cancel, flush, start, transform }, inward = { limit: 1 }, outward = { limit: 0 }) {
    const [started, controller] = [new Deferred(), new TransformStreamDefaultController(this)];
    // Without a transformer of the program, these stand for native steps.
    const convert = given ? promiseOf : samePromise;
    const onChunk = algorithm(transform ?? (chunk => this.enqueue(chunk)), given, convert);
    const [onFlush, onCancel] = [algorithm(flush, given, convert), algorithm(cancel, given)];
    const failBoth = error => {
      throw (this.fail(error), error);
    };
    const perform = chunk => {
      if (sink.state === ERRORING) throw sink.error;
      return upon(finished ? Promise.try(() => this.enqueue(chunk)) : onChunk(chunk, controller), undefined, failBoth);
    };
    let finished;
    const finish = (run, other, succeed, fail) => {
      if (finished) return finished.promise;
      finished = new Deferred();
      react(
        this.hasStopped ? Promise.resolve() : run(),
        () => (other.state === ERRORED ? finished.reject(other.error) : (succeed(), finished.resolve())),
        error => (fail(error), finished.reject(error)),
      );
      return finished.promise;
    };
    const [failSource, failSink] = [error => source.fail(error), error => this.stop(error)];
    const sink = (this.sink = new Sink(
      chunk => (this.blocked ? upon(this.blocked.promise, () => perform(chunk)) : perform(chunk)),
      () =>
        finish(
          () => onFlush(controller),
          source,
          () => source.close(),
          failSource,
        ),
      reason =>
        finish(
          () => onCancel(reason),
          source,
          () => failSource(reason),
          failSource,
        ),
      inward,
    ).start(started.promise));
    const source = (this.source = new Source(
      () => (this.unblock(), (this.pulled = new Deferred()), this.proceed(), this.pulled.promise),
      reason => (
        this.abandon(),
        finish(
          () => onCancel(reason),
          sink,
          () => failSink(reason),
          failSink,
        )
      ),
      outward.limit,
      outward.size,
    ).start(started.promise));
    [this.readable, this.writable] = [streamOf(source), new WritableStream(sink)];
    started.resolve(start && Reflect.apply(start, given, [controller]));
  }
  // These two are for a chunk whose output comes in pieces.
  proceed() {}
  abandon() {}
  unblock() {
    this.blocked = this.blocked?.resolve();
  }
  stop(error) {
    ((this.hasStopped = true), this.sink.fail(error), this.unblock());
  }
  fail(error) {
    (this.source.fail(error), this.stop(error));
  }
  enqueue(chunk) {
    if (!this.source.accepts())
      throw new TypeError(
        "Cannot enqueue a chunk into a TransformStream whose readable side is closed or has already requested close",
      );
    try {
      this.source.enqueue(chunk);
    } catch (error) {
      throw (this.stop(error), this.source.error);
    }
    if (!this.blocked && !this.source.wantsMore()) (this.pulled?.resolve(), (this.blocked = new Deferred()));
  }
}
/** Takes a function that gives the Transformer of an object, and the other members that it shows. */
function asPair(C, transformerOf, ...shown) {
  for (const side of ["readable", "writable"])
    Object.defineProperty(C.prototype, side, {
      get() {
        return transformerOf(this)[side];
      },
      configurable: true,
    });
  const isOther = $hasTransformBrand;
  $hasTransformBrand = o => !!transformerOf(o) || !!isOther?.(o);
  inspectsAs(C, o => {
    const { readable, writable, blocked, stream } = transformerOf(o) || {};
    if (stream) return { readable, writable, backpressure: !!blocked };
    if (readable) return { ...Object.fromEntries(shown.map(key => [key, o[key]])), readable, writable };
    if (C.name !== "TransformStream" && !$prelude.isHost(o)) throw $ERR_INVALID_THIS(C.name);
  });
  return asInterface(C, transformerOf);
}
class TransformStream {
  #transformer;
  constructor(given = {}, first, second) {
    const [inward, outward] = [strategyOf(first, 1), strategyOf(second, 0)];
    const { cancel, flush, readableType, start, transform, writableType } = given ?? {};
    const isValid = $isObject(given) && inward && outward && areCallbacks(cancel, flush, start, transform);
    if (!isValid || readableType !== undefined || writableType !== undefined)
      return constructInEngine(TransformStream, new.target, [given, first, second]);
    this.#transformer = new Transformer(given, { cancel, flush, start, transform }, inward, outward);
    this.#transformer.stream = this;
  }
  static {
    asPair(this, o => $isObject(o) && #transformer in o && o.#transformer);
  }
}
class TransformStreamDefaultController {
  #transformer;
  constructor(transformer = undefined) {
    if (!(transformer instanceof Transformer))
      return constructInEngine(TransformStreamDefaultController, new.target, []);
    this.#transformer = transformer;
  }
  get desiredSize() {
    const { source } = this.#transformer;
    return source.outlet?.hasController === false ? null : source.desiredSize;
  }
  enqueue(chunk = undefined) {
    this.#transformer.enqueue(chunk);
  }
  error(error = undefined) {
    this.#transformer.fail(error);
  }
  terminate() {
    (this.#transformer.source.close(),
      this.#transformer.stop(new TypeError("The TransformStream has been terminated")));
  }
  static {
    asInterface(this, o => $isObject(o) && #transformer in o);
    inspectsAs(this, o => $isObject(o) && #transformer in o && { stream: o.#transformer.stream });
  }
}

/** As in Bun and Node.js, the first write needs no reader. */
function converter(convert, finish) {
  const pass = (x, controller) => void (x.length && controller.enqueue(x));
  return new Transformer(
    undefined,
    {
      transform: (chunk, controller) => pass(convert(chunk), controller),
      flush: controller => pass(finish(), controller),
    },
    { limit: 1 },
    { limit: 1 },
  );
}
const STREAMING = { __proto__: null, stream: true };
function bytesOnly(chunk) {
  if (ArrayBuffer.isView(chunk) || require("node:util/types").isAnyArrayBuffer(chunk)) return chunk;
  throw $ERR_INVALID_ARG_TYPE("chunk", "BufferSource", chunk);
}
class TextDecoderStream {
  #decoder;
  #transformer;
  constructor(label = undefined, options) {
    const decoder = (this.#decoder = new TextDecoder(label, options));
    this.#transformer = converter(
      chunk => $prelude.decode(decoder, bytesOnly(chunk), STREAMING),
      () => $prelude.decode(decoder),
    );
  }
  static {
    asPair(this, o => $isObject(o) && #decoder in o && o.#transformer, "encoding", "fatal", "ignoreBOM");
  }
  get encoding() {
    return this.#decoder.encoding;
  }
  get fatal() {
    return this.#decoder.fatal;
  }
  get ignoreBOM() {
    return this.#decoder.ignoreBOM;
  }
}
class TextEncoderStream {
  #transformer;
  constructor() {
    let half = "";
    function convert(chunk) {
      const text = `${half}${chunk}`;
      half = text.charCodeAt(text.length - 1) >> 10 === 0x36 ? text.slice(-1) : "";
      return encodeText(half ? text.slice(0, -1) : text);
    }
    this.#transformer = converter(convert, () => encodeText(half));
  }
  static {
    asPair(this, o => $isObject(o) && #transformer in o && o.#transformer, "encoding");
  }
  get encoding() {
    return "utf-8";
  }
}

function queuingStrategy(name, { size }) {
  const limits = new WeakMap();
  class Strategy {
    constructor(init) {
      const limit = init?.highWaterMark;
      if (limit === undefined) return constructInEngine(Strategy, new.target, [init]);
      limits.set(this, +limit);
    }
    get highWaterMark() {
      return limits.get(this);
    }
    get size() {
      return size;
    }
  }
  Object.defineProperty(Strategy, "name", { value: name });
  inspectsAs(Strategy, o => limits.has(o) && { highWaterMark: limits.get(o) });
  return asInterface(Strategy, o => limits.has(o));
}

$provide("WritableStream", WritableStream);
$provide("WritableStreamDefaultController", WritableStreamDefaultController);
$provide("WritableStreamDefaultWriter", WritableStreamDefaultWriter);
$provide("TransformStream", TransformStream);
$provide("TransformStreamDefaultController", TransformStreamDefaultController);
$provide("TextDecoderStream", TextDecoderStream);
$provide("TextEncoderStream", TextEncoderStream);
$provideLazily("CountQueuingStrategy", () => queuingStrategy("CountQueuingStrategy", { size: () => 1 }));
$provideLazily("ByteLengthQueuingStrategy", () =>
  queuingStrategy("ByteLengthQueuingStrategy", { size: chunk => chunk.byteLength }),
);
module.exports = { pipe, Transformer, asPair };
