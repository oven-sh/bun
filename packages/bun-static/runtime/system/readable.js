// ReadableStream, by the steps of the standard. The engine has those of the types "bytes" and "direct".

const {
  IN_ENGINE,
  nothing,
  constructInEngine,
  asInterface,
  tag,
  hide,
  invalidState,
  isDictionary,
  joinBytes,
  joinText,
} = require("./interfaces");

const { then } = Promise.prototype;
const upon = (promise, fulfilled, rejected) => then.call(promise, fulfilled, rejected);
const promiseOf = x => ($isObject(x) ? new Promise(resolve => resolve(x)) : Promise.resolve(x));
/** Calls a method of a source, a sink or a transformer, and returns a promise. */
function algorithm(f, self) {
  const context = $sys.context();
  return (...args) => {
    const outer = $sys.context();
    try {
      $sys.setContext(context ?? outer);
      const result = f && Reflect.apply(f, self, args);
      return $prelude.isHost(result) ? promiseOf(result) : Promise.resolve(result);
    } catch (error) {
      return Promise.reject(error);
    } finally {
      $sys.setContext(outer);
    }
  };
}
const areCallbacks = (...all) => all.every(f => f === undefined || typeof f === "function");
/** Undefined if it is not valid. */
function strategyOf(given, usual) {
  if (!isDictionary(given)) return;
  const { highWaterMark = usual } = given ?? {};
  const [limit, size] = [+highWaterMark, given?.size];
  if (limit >= 0 && areCallbacks(size)) return { limit, size };
}

/** A promise that is only made if something asks for it, as is its error. It counts as handled. */
class Outcome {
  isPending = true;
  #made;
  #error;
  get promise() {
    if (!this.#made) {
      upon((this.#made = Promise.withResolvers()).promise, undefined, nothing);
      if (!this.isPending) this.#deliver();
    }
    return this.#made.promise;
  }
  get isWatched() {
    return !!this.#made;
  }
  #deliver() {
    this.#error ? this.#made?.reject(this.#error()) : this.#made?.resolve();
  }
  /** Returns the one to keep, which is new if this has settled already. */
  settle(makeError) {
    if (!this.isPending) return new Outcome().settle(makeError);
    [this.isPending, this.#error] = [false, makeError];
    return (this.#deliver(), this);
  }
}
class Queue {
  items = [];
  total = 0;
  add(chunk, size) {
    if (!(size >= 0 && size < Infinity))
      throw new RangeError("The queuing strategy's chunk size must be a non-negative, finite number");
    (this.items.push(chunk, size), (this.total += size));
  }
  take() {
    const chunk = this.items.shift();
    return ((this.total = Math.max(this.total - this.items.shift(), 0)), chunk);
  }
  clear() {
    this.total = this.items.length = 0;
  }
}

const [OPEN, CLOSED, ERRORED] = [0, 1, 2];
/** The state of a stream and of its controller. */
class Source {
  state = OPEN;
  error;
  lock;
  queue = new Queue();
  ending = new Outcome();
  isDisturbed = false;
  isClosing = false;
  hasStarted = false;
  isPulling = false;
  pullsAgain = false;
  /** Both functions return promises. */
  constructor(pull, cancel, limit, size) {
    [this.onPull, this.onCancel, this.limit, this.size] = [pull, cancel, limit, size];
  }
  start(result) {
    upon(
      promiseOf(result),
      () => ((this.hasStarted = true), this.pull()),
      error => this.fail(error),
    );
    return this;
  }
  get desiredSize() {
    return this.state === OPEN ? this.limit - this.queue.total : this.state === CLOSED ? 0 : null;
  }
  accepts() {
    return !this.isClosing && this.state === OPEN;
  }
  wantsMore() {
    return this.hasStarted && this.accepts() && (this.lock?.requests.length > 0 || this.limit > this.queue.total);
  }
  pull() {
    if (!this.wantsMore()) return;
    if (this.isPulling) return void (this.pullsAgain = true);
    this.isPulling = true;
    const next = () => {
      this.isPulling = false;
      if (this.pullsAgain) ((this.pullsAgain = false), this.pull());
    };
    upon(this.onPull(), next, error => this.fail(error));
  }
  enqueue(chunk) {
    if (!this.accepts()) return;
    if (this.lock?.requests.length) this.lock.requests.shift().resolve({ value: chunk, done: false });
    else
      try {
        const { size } = this;
        this.queue.add(chunk, size ? +size(chunk) : 1);
      } catch (error) {
        throw (this.fail(error), error);
      }
    this.pull();
  }
  close() {
    if (this.accepts() && (this.isClosing = true) && !this.queue.items.length) this.#end(CLOSED);
  }
  fail(error) {
    if (this.state === OPEN) ((this.error = error), this.#end(ERRORED, () => error));
  }
  #end(state, makeError) {
    this.state = state;
    this.onPull = this.onCancel = this.size = undefined;
    (this.queue.clear(), this.ending.settle(makeError), this.lock?.closed.settle(makeError));
    for (const request of this.lock?.requests.splice(0) ?? []) this.read(request);
  }
  cancel(reason) {
    this.isDisturbed = true;
    if (this.state !== OPEN) return this.state === CLOSED ? Promise.resolve() : Promise.reject(this.error);
    const { onCancel } = this;
    return (this.#end(CLOSED), upon(onCancel(reason), nothing));
  }
  /** The request has "resolve" and "reject". */
  read(request) {
    this.isDisturbed = true;
    if (this.state !== OPEN)
      return this.state === CLOSED ? request.resolve({ value: undefined, done: true }) : request.reject(this.error);
    if (!this.queue.items.length) return (this.lock.requests.push(request), this.pull());
    const value = this.queue.take();
    this.isClosing && !this.queue.items.length ? this.#end(CLOSED) : this.pull();
    request.resolve({ value, done: false });
  }
}
/** The state of a reader. */
class Lock {
  requests = [];
  closed = new Outcome();
  constructor(source, isOfBody) {
    if (source.lock) throw invalidState("ReadableStream is locked");
    (this.source = source).lock = this;
    source.onLock?.(isOfBody);
    if (source.state !== OPEN) this.closed.settle(source.state === ERRORED && (() => source.error));
  }
  read() {
    return new Promise((resolve, reject) => this.source.read({ resolve, reject }));
  }
  release() {
    if (!this.source) return;
    this.source.onRelease?.();
    this.source = this.source.lock = undefined;
    this.closed = this.closed.settle(() => invalidState("Reader released"));
    const error = this.requests.length && invalidState("Releasing reader");
    for (const request of this.requests.splice(0)) request.reject(error);
  }
}
const streamOf = source => new ReadableStream(source);
const refusal = what => Promise.reject(invalidState(what));

/** Of a stream of either tier. */
function sourceOf(stream) {
  const ours = $readableStateOf(stream);
  if (ours) return ours;
  const reader = stream.getReader();
  const pull = async () => {
    const { value, done } = await reader.read();
    done ? source.close() : source.enqueue(value);
  };
  const source = new Source(pull, async reason => reader.cancel(reason), 0);
  return source.start();
}
async function chunksOf(source, staysLocked) {
  if (source.isUsed) throw invalidState("ReadableStream has already been used");
  const [lock, chunks] = [new Lock(source, staysLocked), []];
  try {
    for (let step; !(step = await lock.read()).done;)
      if (chunks.push(step.value) > 8 && $prelude.isHeapNearlyFull()) {
        chunks.length = 0;
        const error = new RangeError("Out of memory");
        throw (upon(source.cancel(error), undefined, nothing), error);
      }
    return chunks;
  } finally {
    if (!staysLocked) (lock.release(), (source.isUsed = true));
  }
}
function tee(source) {
  const [lock, cancelled, reasons] = [new Lock(source), Promise.withResolvers(), [undefined, undefined]];
  let [isReading, readsAgain, left] = [false, false, 2];
  function resolve({ value, done }) {
    if (done) return (branches.forEach(branch => branch.close()), left && cancelled.resolve());
    queueMicrotask(() => {
      readsAgain = false;
      for (const branch of branches) branch.enqueue(value);
      isReading = false;
      if (readsAgain) pull();
    });
  }
  function pull() {
    isReading ? (readsAgain = true) : ((isReading = true), source.read({ resolve, reject: nothing }));
    return Promise.resolve();
  }
  const cancel = n => reason => {
    reasons[n] = reason;
    return (--left || cancelled.resolve(source.cancel(reasons)), cancelled.promise);
  };
  const branches = [0, 1].map(n => new Source(pull, cancel(n), 1).start());
  if (source.decoded) for (const branch of branches) branch.decoded = source.decoded;
  upon(
    lock.closed.promise,
    undefined,
    error => (branches.forEach(branch => branch.fail(error)), left && cancelled.resolve()),
  );
  return branches.map(streamOf);
}
/** The engine's stream reads from this one, and only locks it then. */
function makeRealStream() {
  const source = $readableStateOf(this);
  let lock;
  return constructInEngine(ReadableStream, ReadableStream, [
    {
      async pull(controller) {
        const { value, done } = await (lock ??= new Lock(source)).read();
        done ? controller.close() : controller.enqueue(value);
      },
      cancel: reason => (lock ??= new Lock(source)).source.cancel(reason),
    },
    { highWaterMark: 0 },
  ]);
}

/** For serve.js. */
const directSources = new WeakMap();
class ReadableStream {
  #source;
  constructor(given = {}, rules) {
    if (given instanceof Source) return ((this.#source = given), $prelude.crossesAs(this, makeRealStream));
    const strategy = $isObject(given) && strategyOf(rules, 1);
    const { autoAllocateChunkSize, cancel, pull, start, type } = strategy ? given : {};
    if (!strategy || type !== undefined || autoAllocateChunkSize !== undefined || !areCallbacks(cancel, pull, start)) {
      const real = constructInEngine(ReadableStream, new.target, [given, rules]);
      return (type === "direct" && pull && directSources.set(real, given), real);
    }
    const onPull = algorithm(pull, given);
    this.#source = new Source(() => onPull(controller), algorithm(cancel, given), strategy.limit, strategy.size);
    const controller = new ReadableStreamDefaultController(this.#source);
    $prelude.crossesAs(this, makeRealStream);
    this.#source.start(start && Reflect.apply(start, given, [controller]));
  }
  static from(items) {
    const asynchronous = items?.[Symbol.asyncIterator];
    const method = asynchronous ?? items?.[Symbol.iterator];
    if (typeof method !== "function") return $prelude.original("ReadableStream").from(items);
    const iterator = Reflect.apply(method, items, []);
    if (!$isObject(iterator)) throw invalidState("The iterator method must return an object");
    const { next } = iterator;
    async function step(name, f, ...args) {
      const result = await Reflect.apply(f, iterator, args);
      if ($isObject(result)) return result;
      throw new TypeError(`The promise returned by the async iterator's ${name}() method must fulfill with an object`);
    }
    const pull = async () => {
      const result = await step("next", next);
      result.done ? source.close() : source.enqueue(asynchronous ? result.value : await result.value);
    };
    const source = new Source(pull, async (reason, f = iterator.return) => f != null && step("return", f, reason), 0);
    return streamOf(source.start());
  }
  get locked() {
    return !!this.#source.lock || (!!$prelude.crossed(this) && IN_ENGINE);
  }
  cancel(reason = undefined) {
    return this.#source.lock ? refusal("ReadableStream is locked") : this.#source.cancel(reason);
  }
  getReader(options = undefined) {
    return isDictionary(options) && options?.mode === undefined ? new ReadableStreamDefaultReader(this) : IN_ENGINE;
  }
  pipeThrough(pair, options = undefined) {
    const readable = pair?.readable;
    const piped = $inheritsReadableStream(readable) && require("./writable").pipe(this.#source, pair.writable, options);
    return piped ? (upon(piped, undefined, nothing), readable) : IN_ENGINE;
  }
  pipeTo(writable, options = undefined) {
    try {
      return require("./writable").pipe(this.#source, writable, options) ?? IN_ENGINE;
    } catch (error) {
      return Promise.reject(error);
    }
  }
  tee() {
    return tee(this.#source);
  }
  values(options = undefined) {
    return isDictionary(options) ? new Chunks(!!options?.preventCancel, new Lock(this.#source)) : IN_ENGINE;
  }
  blob() {
    return upon(chunksOf(this.#source), chunks => new (require("./bodies").Blob)(chunks));
  }
  bytes() {
    return upon(chunksOf(this.#source), joinBytes);
  }
  json() {
    return upon(chunksOf(this.#source), chunks => JSON.parse(joinText(chunks)));
  }
  text() {
    return upon(chunksOf(this.#source), joinText);
  }
  get [Symbol.for("nodejs.stream.readable")]() {
    return $readableStateOf(this)?.state === OPEN;
  }
  get [Symbol.for("nodejs.stream.errored")]() {
    return $readableStateOf(this)?.state === ERRORED;
  }
  get [Symbol.for("nodejs.stream.disturbed")]() {
    return $readableStateOf(this)?.isDisturbed;
  }
  static {
    asInterface(this, ($readableStateOf = o => ($isObject(o) && #source in o ? o.#source : undefined)));
    hide(this.prototype, Symbol.asyncIterator, this.prototype.values);
  }
}

class ReadableStreamDefaultController {
  #source;
  constructor(source = undefined) {
    if (!(source instanceof Source)) return constructInEngine(ReadableStreamDefaultController, new.target, []);
    this.#source = source;
  }
  #open() {
    if (this.#source.accepts()) return this.#source;
    throw invalidState("Controller is already closed");
  }
  get desiredSize() {
    return this.#source.desiredSize;
  }
  close() {
    this.#open().close();
  }
  enqueue(chunk = undefined) {
    this.#open().enqueue(chunk);
  }
  error(error = undefined) {
    this.#source.fail(error);
  }
  static {
    asInterface(this, o => $isObject(o) && #source in o);
  }
}

const detached = () => refusal("The reader is not attached to a stream");
class ReadableStreamDefaultReader {
  #lock;
  constructor(stream) {
    const source = $readableStateOf(stream);
    if (!source) return constructInEngine(ReadableStreamDefaultReader, new.target, [stream]);
    this.#lock = new Lock(source);
  }
  get closed() {
    return this.#lock.closed.promise;
  }
  cancel(reason = undefined) {
    return this.#lock.source?.cancel(reason) ?? detached();
  }
  read() {
    return this.#lock.source ? this.#lock.read() : detached();
  }
  readMany() {
    const { source } = this.#lock;
    if (!source) throw invalidState("The reader is not attached to a stream");
    if (source.state === ERRORED) throw source.error;
    function drain(value) {
      const size = source.queue.total;
      for (let n = source.queue.items.length; n > 0; n -= 2)
        source.read({ resolve: step => value.push(step.value), reject: nothing });
      return { value, size, done: !value.length };
    }
    if (source.state === CLOSED || source.queue.items.length) return drain([]);
    return upon(this.#lock.read(), step => drain(step.done ? [] : [step.value]));
  }
  releaseLock() {
    this.#lock.release();
  }
  static {
    asInterface(this, o => $isObject(o) && #lock in o);
  }
}

class Chunks {
  #staysOpen;
  #lock;
  #latest;
  #waiting = 0;
  constructor(staysOpen, lock) {
    [this.#staysOpen, this.#lock] = [staysOpen, lock];
  }
  #inTurn(run) {
    return (this.#latest = this.#waiting++ && this.#latest ? upon(this.#latest, run, run) : run());
  }
  next() {
    const lock = this.#lock;
    const read = (resolve, reject) =>
      lock.source
        ? lock.source.read({
            resolve: step => (step.done ? lock.release() : this.#waiting--, resolve(step)),
            reject: error => (lock.release(), reject(error)),
          })
        : resolve({ value: undefined, done: true });
    return this.#inTurn(() => new Promise(read));
  }
  return(value) {
    return this.#inTurn(() => {
      const cancelled = !this.#staysOpen && this.#lock.source?.cancel(value);
      return (this.#lock.release(), upon(Promise.resolve(cancelled), () => ({ value, done: true })));
    });
  }
  [Symbol.asyncIterator]() {
    return this;
  }
  [Symbol.asyncDispose]() {
    return upon(this.return(), nothing);
  }
}
delete tag(Chunks.prototype, "ReadableStream AsyncIterator").constructor;

const consumer = (name, convert) => stream =>
  $readableStateOf(stream)
    ? upon(chunksOf($readableStateOf(stream)), convert)
    : $inEngine(`Bun.readableStreamTo${name}`)(stream);
$provide("Bun.readableStreamToArray", consumer("Array"));
$provide(
  "Bun.readableStreamToArrayBuffer",
  consumer("ArrayBuffer", chunks => joinBytes(chunks).buffer),
);
$provide(
  "Bun.readableStreamToBlob",
  consumer("Blob", chunks => new (require("./bodies").Blob)(chunks)),
);
$provide("Bun.readableStreamToBytes", consumer("Bytes", joinBytes));
$provide(
  "Bun.readableStreamToJSON",
  consumer("JSON", chunks => JSON.parse(joinText(chunks))),
);
$provide("Bun.readableStreamToText", consumer("Text", joinText));
$provide("ReadableStream", ReadableStream);
$provide("ReadableStreamDefaultController", ReadableStreamDefaultController);
$provide("ReadableStreamDefaultReader", ReadableStreamDefaultReader);
// prettier-ignore
module.exports = { OPEN, CLOSED, ERRORED, upon, promiseOf, algorithm, areCallbacks, strategyOf, refusal, Outcome, Queue, Source, Lock, ReadableStream, streamOf, sourceOf, chunksOf, tee, directSources };
