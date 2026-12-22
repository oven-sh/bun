// Streams of the type "direct", and bodies that are asynchronous iterables, which are such streams.
// As JSDirectStreamController.cpp and BunAsyncIterableSource.cpp. What a server or a file makes of them is in drain.js.

// prettier-ignore
const { constructInEngine, codedTypeError, anyBytesIn, joinText, ByteBuffer, checkGrowth } = require("./interfaces");
// prettier-ignore
const { OPEN, upon, asPromise, promiseOf, quietly, callIn, attempt, doNothing, Source, Lock, ReadableStream, streamOf } = require("./readable");

/** A text or bytes. */
function validChunk(chunk) {
  const valid = typeof chunk === "string" ? chunk : anyBytesIn(chunk);
  if (valid !== undefined) return valid;
  if (chunk instanceof String) return `${chunk}`;
  const code = chunk == null ? "ERR_STREAM_NULL_VALUES" : "ERR_INVALID_ARG_TYPE";
  throw codedTypeError(code, "write() expects a string, ArrayBufferView, or ArrayBuffer");
}

/** The underlying source, and the feed of its stream. */
class Steps {
  context = $sys.context();
  constructor(self, pull, cancel, close, limit) {
    this.self = self;
    this.onPull = pull;
    this.onCancel = cancel;
    this.onClose = close;
    this.limit = limit;
  }
  open(source) {
    source.begin(this);
  }
  pull(controller) {
    if (!this.onPull) throw new TypeError("underlyingSource.pull is not a function");
    return callIn(this.context, this.onPull, this.self, [controller]);
  }
  cancel(reason) {
    return attempt(this.context, this.onCancel, this.self, [reason]);
  }
  close(reason) {
    if (this.onClose) Reflect.apply(this.onClose, this.self, [reason]);
  }
  makeReal() {
    const bound = f => f && (x => callIn(this.context, f, this.self, [x]));
    const [pull, cancel, close] = [this.onPull, this.onCancel, this.onClose].map(bound);
    return constructInEngine(ReadableStream, ReadableStream, [
      { __proto__: null, type: "direct", pull, cancel, close },
      { __proto__: null, highWaterMark: this.limit },
    ]);
  }
}

const { nextTick } = process;
class DirectSource extends Source {
  /** Undefined once the source has ended, which may be before the stream does. */
  #steps;
  #controller;
  #buffer;
  #room;
  /** "text" or "array", if all the chunks are gathered for one result. */
  #how;
  #gathered;
  #textLength = 0;
  /** What was left when the source ended, for the next read. */
  #last;
  /** The promise of the writes that have filled the buffer, and their size. */
  #blocked;
  #blockedSize = 0;
  #willFlush = false;
  /** Within a call of "pull", a flush and an end wait for it to return. */
  #isInPull = false;
  #flushesLater = false;
  #laterEnd;
  get direct() {
    return this.feed?.self;
  }
  begin(steps, how) {
    const { limit } = steps;
    this.#steps = steps;
    this.#room = limit > 0 ? Math.max(Math.trunc(limit), 1) : 65536;
    if ((this.#how = how)) this.#gathered = [];
    else this.#buffer = new ByteBuffer();
    this.onCancel = reason => this.#stop()?.cancel(reason);
    const isOver = () => !this.#steps || !!this.#laterEnd;
    const close = reason => {
      try {
        if (!isOver()) this.#close(reason);
      } catch (error) {
        throw (this.fail(error), error);
      }
    };
    this.#controller = {
      __proto__: null,
      write: chunk => (isOver() ? 0 : this.#write(chunk)),
      end: () => close(),
      close,
      flush: (wait = false) => (isOver() ? undefined : (this.#flush(), wait ? this.#blocked?.promise : undefined)),
      error: error => void (isOver() || this.fail(error)),
    };
  }
  #unblock(result) {
    this.#blocked = this.#blocked?.resolve(result);
  }
  #stop() {
    const steps = this.#steps;
    this.#steps = this.#buffer = undefined;
    return (this.#unblock(false), steps);
  }
  #take() {
    if (this.#buffer?.size) return (this.#unblock(this.#blockedSize), this.#buffer.take());
  }
  #write(chunk) {
    if (this.#how) {
      const count = this.#gathered.length;
      if (!(count & 15)) checkGrowth(count, 8);
      if (this.#how === "array") return (this.#gathered.push(chunk), chunk.byteLength || chunk.length);
      const valid = typeof chunk === "string" || ArrayBuffer.isView(chunk) ? chunk : anyBytesIn(chunk);
      if (valid === undefined) throw new TypeError("Expected text, ArrayBuffer or ArrayBufferView");
      if (typeof valid === "string") {
        const total = this.#textLength + valid.length;
        if (total > 2 ** 16) checkGrowth(total - 1, 1);
        this.#textLength = total;
      }
      return (this.#gathered.push(valid), valid.byteLength ?? valid.length);
    }
    const count = this.#buffer.add(validChunk(chunk));
    if (!this.#willFlush && (!this.#isInPull || this.#flushesLater)) {
      this.#willFlush = true;
      nextTick(() => ((this.#willFlush = false), this.#flush()));
    }
    if (this.#buffer.size < this.#room) return count;
    if (!this.#blocked) [this.#blocked, this.#blockedSize] = [Promise.withResolvers(), 0];
    return ((this.#blockedSize += count), this.#blocked.promise);
  }
  #flush() {
    if (!this.#steps || !this.lock) return;
    const { requests } = this.lock;
    if (!requests.length) return void (this.#flushesLater ||= this.#isInPull);
    const value = this.#take();
    if (!value) return;
    if (this.isPulling && requests.length > 1) this.pullsAgain = true;
    requests.shift().resolve({ value, done: false });
  }
  #close(reason) {
    if (this.state !== OPEN) return;
    if (this.#isInPull) return void (this.#laterEnd = { reason });
    if (!this.#steps) return;
    if (reason) return this.fail(reason);
    const [value, steps] = [this.#take(), this.#stop()];
    if (this.#how === "text") this.#gathered = joinText(this.#gathered);
    const request = value && this.lock?.requests.shift();
    if (value && !request) this.#last = value;
    else (request?.resolve({ value, done: false }), this.finish());
    steps.close(reason);
  }
  fail(error) {
    const steps = this.#stop();
    (super.fail(error), steps?.close(error));
  }
  /** Whether it has not thrown. */
  #callPull() {
    this.isPulling = this.#isInPull = true;
    this.#flushesLater = false;
    try {
      const promise = asPromise(this.#steps.pull(this.#controller));
      [this.#isInPull, this.isPulling] = [false, !!promise];
      const failed = error => ((this.isPulling = false), this.fail(error));
      return (promise && upon(promise, () => this.#pulled(), failed), true);
    } catch (error) {
      this.isPulling = this.#isInPull = false;
      return (this.fail(error), false);
    }
  }
  #afterPull() {
    const end = this.#laterEnd;
    this.#laterEnd = undefined;
    end ? this.#close(end.reason) : this.#flush();
  }
  #pulled() {
    this.#flush();
    this.isPulling = false;
    if (this.#how) return this.#close();
    while (this.pullsAgain && ((this.pullsAgain = false), this.#steps) && this.lock?.requests.length) {
      if (!this.#callPull()) return;
      const isPending = this.isPulling;
      this.isPulling = true;
      this.#afterPull();
      if ((this.isPulling = isPending)) return;
    }
  }
  read(request) {
    this.isDisturbed = true;
    if (this.state !== OPEN) return this.answerEnded(request);
    const [value, { requests }] = [this.#last, this.lock];
    this.#last = undefined;
    if (value) return (request.resolve({ value, done: false }), this.finish());
    // The read of a reader only waits once "pull" has returned, and so gets all that it wrote as one chunk.
    const isOfReader = !!request.promise;
    if (!isOfReader) requests.push(request);
    if (!this.#steps || this.#isInPull) return void (isOfReader && request.resolve({ value: undefined, done: true }));
    this.isPulling ? (this.pullsAgain = true) : this.#callPull();
    if (this.state !== OPEN) return void (isOfReader && this.answerEnded(request));
    if (!isOfReader || !this.#laterEnd) return (isOfReader && requests.push(request), this.#afterPull());
    // The read fails if "close" throws, even though it has its chunk by then.
    let settle;
    const resolve = result => (settle = () => request.resolve(result));
    requests.push({ resolve, reject: error => request.reject(error) });
    try {
      (this.#afterPull(), settle?.());
    } catch (error) {
      request.reject(error);
    }
  }
  takeChunks() {
    return 1;
  }
  /** For consumers.js. */
  gather(how) {
    const steps = this.takeFeed();
    if (how !== "text" && how !== "array") return gatherBytes(this, steps, how);
    this.begin(steps, how);
    try {
      const lock = new Lock(this);
      return upon(lock.read(), () => {
        const result = this.#gathered;
        return (lock.release(), (this.#gathered = undefined), result);
      });
    } catch (error) {
      return Promise.reject(error);
    }
  }
}
function gatherBytes(source, steps, how) {
  const [buffer, { promise, resolve, reject }] = [new ByteBuffer(), Promise.withResolvers()];
  let [isClosed, isInPull] = [false, true];
  source.isHeld = source.isDisturbed = true;
  const finish = () => ((source.isHeld = false), source.finish());
  const fail = error => ((source.isHeld = false), source.fail(error), reject(error));
  function close(reason) {
    if (isClosed) return;
    ((isClosed = true), steps.close(reason));
    if (reason) return fail(reason);
    if (!isInPull) finish();
    resolve(how === "bytes" ? buffer.take() : buffer.take().buffer);
  }
  try {
    if (!steps.onPull)
      throw new TypeError("The 'pull' method of a direct ReadableStream's underlying source is not a function");
    const pulled = asPromise(
      steps.pull({
        start() {},
        write: chunk => (isClosed ? undefined : buffer.add(validChunk(chunk))),
        end: () => close(),
        close,
        flush: () => (isClosed ? undefined : 0),
      }),
    );
    isInPull = false;
    if (pulled)
      upon(
        upon(pulled, () => close(), fail),
        undefined,
        fail,
      );
    if (!pulled || isClosed) finish();
    return promise;
  } catch (error) {
    return (quietly(promise), fail(error), Promise.reject(error));
  }
}
function directSource(self, pull, cancel, close, limit) {
  const source = new DirectSource(doNothing, doNothing, 0);
  return ((source.feed = new Steps(self, pull, cancel, close, limit)), source);
}

/** The underlying source for an asynchronous iterator. */
class Iteration {
  /** Undefined once it has failed or been closed. */
  #iterator;
  #controller;
  #pulling;
  #isCancelled = false;
  constructor(iterator) {
    this.#iterator = iterator;
  }
  #closeIterator() {
    const iterator = this.#iterator;
    this.#iterator = undefined;
    const close = iterator?.return;
    if (typeof close === "function") return Promise.resolve(Reflect.apply(close, iterator, []));
  }
  async #run() {
    const { resolve, reject } = this.#pulling;
    try {
      while (!this.#isCancelled) {
        let value;
        try {
          const result = this.#iterator.next(this.#controller);
          const promise = asPromise(result) ?? promiseOf(result);
          // What is ready is written in the same turn, and so may make one chunk.
          const [state, ready] = $prelude.stateOfPromise(promise);
          const step = state === 1 ? ready : await promise;
          if (this.#isCancelled) return;
          if (!$isObject(step)) throw new TypeError("Async iterator result is not an object");
          if (step.done) break;
          ({ value } = step);
        } catch (error) {
          throw ((this.#iterator = undefined), error);
        }
        if (value == null || this.#isCancelled) continue;
        const wrote = this.#controller.write(value);
        if (wrote instanceof Promise) await wrote;
        else if (wrote < 0) await this.#controller.flush(true);
      }
      if (this.#isCancelled) return;
      const ended = this.#controller.end();
      if (ended instanceof Promise) await ended;
      await this.#closeIterator();
      resolve();
    } catch (error) {
      const settle = () => (this.#isCancelled ? resolve() : reject(error));
      const closed = this.#closeIterator();
      closed ? upon(closed, settle, settle) : settle();
    }
  }
  pull(controller) {
    if (this.#isCancelled) return;
    this.#controller = controller;
    if (!this.#pulling) ((this.#pulling = Promise.withResolvers()), upon(this.#run(), undefined, this.#pulling.reject));
    return this.#pulling.promise;
  }
  cancel() {
    this.#isCancelled = true;
    return (this.#pulling?.resolve(), this.#closeIterator());
  }
  close() {
    const closed = this.cancel();
    if (closed) quietly(closed);
  }
}
/** The function is called on "self" for the iterator. */
function streamOfIterable(iterate, self) {
  const iterator = Reflect.apply(iterate, self, []);
  if (!$isObject(iterator) || typeof iterator.next !== "function") throw new TypeError("Expected an async generator");
  const { pull, cancel, close } = Iteration.prototype;
  return streamOf(directSource(new Iteration(iterator), pull, cancel, close));
}

module.exports = { validChunk, directSource, streamOfIterable };
