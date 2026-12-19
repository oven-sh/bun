// WritableStream, TransformStream and pipes, by the steps of the standard.

const {
  nothing,
  constructInEngine,
  asInterface,
  invalidState,
  isDictionary,
  viewOf,
  joinBytes,
  codedTypeError,
  IN_ENGINE,
} = require("./interfaces");
const { OPEN, CLOSED, ERRORED, upon, promiseOf, algorithm, areCallbacks, strategyOf, refusal } = require("./readable");
const { Outcome, Queue, Source, Lock, streamOf } = require("./readable");

const ERRORING = 3;
const END = {};
/** The state of a stream and of its controller. */
class Sink {
  state = OPEN;
  error;
  pen;
  queue = new Queue();
  ending = new Outcome();
  aborter = new AbortController();
  writes = [];
  closing;
  aborting;
  /** The write or the close that the sink is working on. */
  current;
  hasStarted = false;
  constructor(write, close, abort, { limit, size }) {
    [this.onWrite, this.onClose, this.onAbort, this.limit, this.size] = [write, close, abort, limit, size];
    this.isFull = limit <= 0;
  }
  start(result) {
    upon(
      promiseOf(result),
      () => ((this.hasStarted = true), this.#advance()),
      error => ((this.hasStarted = true), this.#rejected(error)),
    );
    return this;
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
    if (!this.hasStarted || this.current) return;
    if (this.state === ERRORING) return this.#finishErroring();
    if (!this.queue.items.length) return;
    const [chunk] = this.queue.items;
    const request = (this.current = chunk === END ? (this.queue.take(), this.closing) : this.writes.shift());
    const done = chunk === END ? this.onClose() : this.onWrite(chunk);
    const succeed = () => {
      (request.resolve(), (this.current = undefined));
      if (chunk !== END) return (this.queue.take(), this.#weigh(), this.#advance());
      (this.aborting?.resolve(), this.#forget());
      [this.state, this.error, this.closing, this.aborting] = [CLOSED];
      (this.pen?.closed.settle(), this.ending.settle());
    };
    upon(done, succeed, error => {
      (request.reject(error), (this.current = undefined));
      if (chunk === END) (this.aborting?.reject(error), (this.closing = this.aborting = undefined));
      this.#rejected(error);
    });
  }
  #rejected(error) {
    this.state === OPEN ? this.fail(error) : this.#finishErroring();
  }
  fail(error) {
    if (this.state !== OPEN) return;
    [this.state, this.error] = [ERRORING, error];
    if (this.pen) this.pen.ready = this.pen.ready.settle(() => error);
    this.#advance();
  }
  #finishErroring() {
    const { error, aborting, onAbort } = this;
    [this.state, this.aborting] = [ERRORED];
    (this.queue.clear(), this.#forget());
    for (const request of this.writes.splice(0)) request.reject(error);
    const finish = () => {
      (this.closing?.reject(error), (this.closing = undefined));
      if (this.pen?.closed.isPending) this.pen.closed.settle(() => error);
      this.ending.settle(() => error);
    };
    if (!aborting?.isFirst) return (aborting?.reject(error), finish());
    upon(
      onAbort(error),
      () => (aborting.resolve(), finish()),
      failure => (aborting.reject(failure), finish()),
    );
  }
  abort(reason) {
    if (!this.hasEnded()) this.aborter.abort(reason);
    if (this.hasEnded()) return Promise.resolve();
    const { promise } = (this.aborting ??= { ...Promise.withResolvers(), isFirst: this.state === OPEN });
    return (this.fail(reason), promise);
  }
  close() {
    if (this.closing) return refusal("Cannot close a WritableStream that is already closing");
    if (this.hasEnded()) return refusal("Cannot close a WritableStream that is closed or errored");
    const { promise } = (this.closing = Promise.withResolvers());
    if (this.isFull && this.state === OPEN) this.pen?.ready.settle();
    return (this.queue.add(END, 0), this.#advance(), promise);
  }
  write(chunk) {
    const { pen, size } = this;
    let weight = 1;
    try {
      if (size && this.state === OPEN && !this.closing) weight = +size(chunk);
    } catch (error) {
      this.fail(error);
    }
    if (pen !== this.pen)
      return Promise.reject(
        new TypeError("This WritableStreamDefaultWriter was released while the queuing strategy's size() was running"),
      );
    if (this.state !== ERRORED && (this.closing || this.state === CLOSED))
      return Promise.reject(new TypeError("Cannot write to a WritableStream that is closing or closed"));
    if (this.state !== OPEN) return Promise.reject(this.error);
    const request = Promise.withResolvers();
    this.writes.push(request);
    try {
      this.queue.add(chunk, weight);
    } catch (error) {
      return (this.fail(error), request.promise);
    }
    return (this.#weigh(), this.#advance(), request.promise);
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
    if (!this.sink) return;
    let error;
    const makeError = () => (error ??= invalidState("Writer has been released"));
    [this.ready, this.closed] = [this.ready.settle(makeError), this.closed.settle(makeError)];
    this.sink = this.sink.pen = undefined;
  }
}

/** Undefined if the engine has the destination, or has to word an error. */
function pipe(source, destination, options) {
  const sink = $writableStateOf(destination);
  if (!sink || !isDictionary(options)) return;
  const { preventAbort, preventCancel, preventClose, signal } = options ?? {};
  if (signal !== undefined && !(signal instanceof AbortSignal)) return;
  if (source.lock || sink.pen) throw invalidState(`The ${source.lock ? "Readable" : "Writable"}Stream is locked`);
  const isAborted = signal?.aborted;
  const [lock, pen, result] = [new Lock(source), new Pen(sink), Promise.withResolvers()];
  source.isDisturbed = true;
  let [isEnding, written] = [false, Promise.resolve()];
  function finish(...errors) {
    (pen.release(), lock.release(), signal?.removeEventListener("abort", abort));
    errors.length ? result.reject(errors[0]) : result.resolve();
  }
  function end(action, ...errors) {
    if (isEnding) return;
    isEnding = true;
    const act = () => (action ? upon(action(), () => finish(...errors), finish) : finish(...errors));
    const wait = (last = written) => upon(last, () => void (last === written ? act() : wait()));
    sink.state === OPEN && !sink.closing ? wait() : act();
  }
  function abort() {
    const { reason } = signal;
    const both = () => [
      !preventAbort && sink.state === OPEN && sink.abort(reason),
      !preventCancel && source.state === OPEN && source.cancel(reason),
    ];
    end(() => Promise.all(both()), reason);
  }
  if (isAborted) return (abort(), result.promise);
  signal?.addEventListener("abort", abort, { $kResistStopPropagation: true });
  const sourceFailed = error => end(!preventAbort && (() => sink.abort(error)), error);
  const sinkFailed = error => end(!preventCancel && (() => source.cancel(error)), error);
  const close = () =>
    sink.closing || sink.state === CLOSED
      ? Promise.resolve()
      : sink.state === ERRORED
        ? Promise.reject(sink.error)
        : sink.close();
  const sourceClosed = () => end(!preventClose && close);
  if (source.state === ERRORED) sourceFailed(source.error);
  else if (sink.state === ERRORED) sinkFailed(sink.error);
  else if (source.state === CLOSED) sourceClosed();
  else if (sink.closing || sink.state === CLOSED)
    sinkFailed(new TypeError("The destination WritableStream closed before all of the data could be piped to it"));
  (upon(lock.closed.promise, sourceClosed, sourceFailed), upon(pen.closed.promise, undefined, sinkFailed));
  function resolve({ value, done }) {
    if (done) return;
    written = upon(Promise.resolve(), () => {
      const promise = pen.sink && upon(sink.write(value), undefined, nothing);
      return (step(), promise);
    });
  }
  const read = () => void (isEnding || source.read({ resolve, reject: nothing }));
  const step = () => void (isEnding || upon(pen.ready.promise, read, nothing));
  return (step(), result.promise);
}

/** The engine's stream writes to this one, and only locks it then. */
function makeRealStream() {
  const sink = $writableStateOf(this);
  let pen;
  const locked = () => (pen ??= new Pen(sink)).sink;
  const release = () => (pen = pen?.release());
  return constructInEngine(WritableStream, WritableStream, [
    {
      start: controller => void upon(sink.ending.promise, undefined, error => controller.error(error)),
      write: chunk => locked().write(chunk).finally(release),
      close: () => locked().close().finally(release),
      abort: reason => locked().abort(reason).finally(release),
    },
  ]);
}
class WritableStream {
  #sink;
  constructor(given = {}, rules) {
    if (given instanceof Sink) return ((this.#sink = given), $prelude.crossesAs(this, makeRealStream));
    const strategy = $isObject(given) && strategyOf(rules, 1);
    const { abort, close, start, type, write } = strategy ? given : {};
    if (!strategy || type !== undefined || !areCallbacks(abort, close, start, write))
      return constructInEngine(WritableStream, new.target, [given, rules]);
    const onWrite = algorithm(write, given);
    this.#sink = new Sink(
      chunk => onWrite(chunk, controller),
      algorithm(close, given),
      algorithm(abort, given),
      strategy,
    );
    const controller = new WritableStreamDefaultController(this.#sink);
    $prelude.crossesAs(this, makeRealStream);
    this.#sink.start(start && Reflect.apply(start, given, [controller]));
  }
  get locked() {
    return !!this.#sink.pen || (!!$prelude.crossed(this) && IN_ENGINE);
  }
  abort(reason = undefined) {
    return this.#sink.pen ? refusal("Cannot abort a locked WritableStream") : this.#sink.abort(reason);
  }
  close() {
    return this.#sink.pen ? refusal("Cannot close a locked WritableStream") : this.#sink.close();
  }
  getWriter() {
    return new WritableStreamDefaultWriter(this);
  }
  static {
    asInterface(this, ($writableStateOf = o => ($isObject(o) && #sink in o ? o.#sink : undefined)));
  }
}
class WritableStreamDefaultController {
  #sink;
  constructor(sink = undefined) {
    if (!(sink instanceof Sink)) return constructInEngine(WritableStreamDefaultController, new.target, []);
    this.#sink = sink;
  }
  get signal() {
    return this.#sink.aborter.signal;
  }
  error(error = undefined) {
    this.#sink.fail(error);
  }
  static {
    asInterface(this, o => $isObject(o) && #sink in o);
  }
}
const UNBOUND = "Writer is not bound to a WritableStream";
class WritableStreamDefaultWriter {
  #pen;
  constructor(stream) {
    const sink = $writableStateOf(stream);
    if (!sink) return constructInEngine(WritableStreamDefaultWriter, new.target, [stream]);
    this.#pen = new Pen(sink);
  }
  get closed() {
    return this.#pen.closed.promise;
  }
  get desiredSize() {
    const { sink } = this.#pen;
    if (!sink) throw invalidState(UNBOUND);
    return sink.state === OPEN ? sink.limit - sink.queue.total : sink.state === CLOSED ? 0 : null;
  }
  get ready() {
    return this.#pen.ready.promise;
  }
  abort(reason = undefined) {
    return this.#pen.sink?.abort(reason) ?? refusal(UNBOUND);
  }
  close() {
    return this.#pen.sink?.close() ?? refusal(UNBOUND);
  }
  releaseLock() {
    this.#pen.release();
  }
  write(chunk = undefined) {
    return this.#pen.sink?.write(chunk) ?? refusal(UNBOUND);
  }
  static {
    asInterface(this, o => $isObject(o) && #pen in o);
  }
}

class Transformer {
  /** While the readable side has enough. */
  blocked = Promise.withResolvers();
  constructor(given, { cancel, flush, start, transform }, inward = { limit: 1 }, outward = { limit: 0 }) {
    const [started, controller] = [Promise.withResolvers(), new TransformStreamDefaultController(this)];
    const onChunk = algorithm(transform ?? (chunk => this.enqueue(chunk)), given);
    const [onFlush, onCancel] = [algorithm(flush, given), algorithm(cancel, given)];
    const perform = chunk => {
      if (sink.state === ERRORING) throw sink.error;
      return upon(finished ? Promise.try(() => this.enqueue(chunk)) : onChunk(chunk, controller), undefined, error => {
        throw (this.fail(error), error);
      });
    };
    let finished;
    const finish = (run, other, succeed, fail) => {
      if (finished) return finished.promise;
      const { promise, resolve, reject } = (finished = Promise.withResolvers());
      upon(
        this.hasStopped ? Promise.resolve() : run(),
        () => (other.state === ERRORED ? reject(other.error) : (succeed(), resolve())),
        error => (fail(error), reject(error)),
      );
      return promise;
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
      () => (this.#unblock(), (this.pulled = Promise.withResolvers()).promise),
      reason =>
        finish(
          () => onCancel(reason),
          sink,
          () => failSink(reason),
          failSink,
        ),
      outward.limit,
      outward.size,
    ).start(started.promise));
    [this.readable, this.writable] = [streamOf(source), new WritableStream(sink)];
    started.resolve(start && Reflect.apply(start, given, [controller]));
  }
  #unblock() {
    this.blocked = this.blocked?.resolve();
  }
  stop(error) {
    ((this.hasStopped = true), this.sink.fail(error), this.#unblock());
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
    if (!this.blocked && !this.source.wantsMore()) (this.pulled?.resolve(), (this.blocked = Promise.withResolvers()));
  }
}
const transformers = new WeakMap();
const isTransform = ($hasTransformBrand = o => transformers.has(o));
/** A class whose objects are in that map. */
function asPair(C) {
  for (const side of ["readable", "writable"])
    Object.defineProperty(C.prototype, side, {
      get() {
        return transformers.get(this)[side];
      },
      configurable: true,
    });
  return asInterface(C, isTransform);
}
class TransformStream {
  constructor(given = {}, first, second) {
    const [inward, outward] = [strategyOf(first, 1), strategyOf(second, 0)];
    const { cancel, flush, readableType, start, transform, writableType } = given ?? {};
    const isValid = $isObject(given) && inward && outward && areCallbacks(cancel, flush, start, transform);
    if (!isValid || readableType !== undefined || writableType !== undefined)
      return constructInEngine(TransformStream, new.target, [given, first, second]);
    transformers.set(this, new Transformer(given, { cancel, flush, start, transform }, inward, outward));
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
    return this.#transformer.source.desiredSize;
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
class TextDecoderStream {
  #decoder;
  constructor(label = undefined, options) {
    const decoder = (this.#decoder = new TextDecoder(label, options));
    transformers.set(
      this,
      converter(
        chunk => decoder.decode(chunk ?? null, { stream: true }),
        () => decoder.decode(),
      ),
    );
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
  constructor() {
    const encoder = new TextEncoder();
    let half = "";
    function convert(chunk) {
      const text = `${half}${chunk}`;
      half = text.charCodeAt(text.length - 1) >> 10 === 0x36 ? text.slice(-1) : "";
      return encoder.encode(half ? text.slice(0, -1) : text);
    }
    transformers.set(
      this,
      converter(convert, () => encoder.encode(half)),
    );
  }
  get encoding() {
    return "utf-8";
  }
}

/** As in compression.js. */
const DECODERS = { "__proto__": null, "deflate": 2, "gzip": 4, "deflate-raw": 6 };
class DecompressionStream {
  constructor(format, ...rest) {
    if (typeof format !== "string" || !DECODERS[format] || rest.length)
      return constructInEngine(DecompressionStream, new.target, [format, ...rest]);
    const id = $sys.codecOpen(DECODERS[format], new Int32Array([15, -1, 8, 0]), -1);
    const [token, scratch] = [require("./compression").tokenFor(id), new Uint8Array(65536)];
    const close = () => (token.release &&= $sys.codecClose(id));
    async function decode(chunk, flush) {
      if (typeof chunk !== "string" && !viewOf(chunk)) {
        // This throws.
        const { readable, writable } = constructInEngine(DecompressionStream, DecompressionStream, [format]);
        await Promise.all([readable.getReader().read(), writable.getWriter().write(chunk)]);
      }
      const input = joinBytes([chunk]);
      let [room, left] = [0, input.length];
      while (!room && transformer.source.accepts()) {
        const result = $sys.codecStep(id, flush, input, input.length - left, left, scratch, 0, scratch.length);
        if (result.length !== 2 || (format === "gzip" && result[0] && result[1]))
          throw (close(), new TypeError(flush ? "unexpected end of file" : "inflate failed"));
        [room, left] = result;
        if (room < scratch.length) transformer.enqueue(scratch.slice(0, scratch.length - room));
        if (!room && !flush) await transformer.blocked?.promise;
      }
      if (room && left)
        throw (
          close(),
          codedTypeError(
            "ERR_TRAILING_JUNK_AFTER_STREAM_END",
            "Trailing junk found after the end of the compressed stream",
          )
        );
    }
    const steps = { transform: chunk => decode(chunk, 0), flush: () => decode("", 4).then(close), cancel: close };
    const transformer = new Transformer(undefined, steps, { limit: 1 }, { limit: 1 });
    transformers.set(this, transformer);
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
  return asInterface(Object.defineProperty(Strategy, "name", { value: name }), o => limits.has(o));
}

$provide("WritableStream", WritableStream);
$provide("WritableStreamDefaultController", WritableStreamDefaultController);
$provide("WritableStreamDefaultWriter", WritableStreamDefaultWriter);
$provide("TransformStream", asPair(TransformStream));
$provide("TransformStreamDefaultController", TransformStreamDefaultController);
$provideLazily("DecompressionStream", () => asPair(DecompressionStream));
$provideLazily("TextDecoderStream", () => asPair(TextDecoderStream));
$provideLazily("TextEncoderStream", () => asPair(TextEncoderStream));
$provideLazily("CountQueuingStrategy", () => queuingStrategy("CountQueuingStrategy", { size: () => 1 }));
$provideLazily("ByteLengthQueuingStrategy", () =>
  queuingStrategy("ByteLengthQueuingStrategy", { size: chunk => chunk.byteLength }),
);
module.exports = { pipe };
