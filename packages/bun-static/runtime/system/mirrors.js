// The engine's streams for static ones. The engine has the locks and the queues, so that its native readers and writers
// get each chunk when they would without this tier. The sources, the sinks and the timing of their steps stay here.

const { OURS, nothing, constructInEngine, callInEngine, withFirstMembers } = require("./interfaces");
const { OPEN, CLOSED, ERRORED, DONE, upon, react, Deferred, quietly, Lock } = require("./readable");

/** As StaticStreamFlag in WebStreamsExports.cpp. */
const [DISTURBED, LOCKED, CONSUMED, READABLE, WANTS_MORE, HAS_CONTROLLER] = [1, 2, 4, 8, 16, 32];
/** The result of "start", since the engine's stream is started natively and at once. */
const NEVER = { __proto__: null, then: nothing };
/** Chunks that are in the queue already keep their sizes, which are in the list. */
const strategyFor = (highWaterMark, size, known) => ({
  __proto__: null,
  highWaterMark,
  size: size && (chunk => (known.length ? known.shift() : size(chunk))),
});

/**
 * While static code has locked the stream, this only shows its state. Otherwise the queue moves here.
 * A stream of a feed has nothing in its queue, and stays static until the engine uses it. Then this reads it.
 */
class SourceMirror {
  #source;
  #isOfFeed;
  controller;
  #sizes = [];
  /** The flags that are due to static code. */
  #shown = 0;
  #lock;
  #isReading = false;
  #hasEnded = false;
  constructor(source) {
    this.#source = source;
    this.#isOfFeed = source.isOfFeed;
    const steps = {
      __proto__: null,
      type: source.isOfBytes ? "bytes" : undefined,
      autoAllocateChunkSize: source.chunkSize,
      start: controller => ((this.controller = withFirstMembers(controller)), NEVER),
      pull: () => void (this.#isOfFeed ? this.#read() : (this.takeQueue(), source.pull())),
      cancel: reason => source.cancel(reason),
    };
    const strategy = strategyFor(this.#isOfFeed ? 0 : source.limit, source.size, this.#sizes);
    this.real = constructInEngine(ReadableStream, ReadableStream, [steps, strategy]);
    if (source.origin || source.feed?.statusOfFile)
      $prelude.engine("beforeWrite", this.real, () => (source.origin?.showFailure(), source.origin?.descriptor?.()));
    const fail = error => source.state === OPEN && source.fail(error);
    if (source.state === OPEN) upon($prelude.engine("endingOfStream", this.real), () => source.finish(), fail);
    (this.#poll(), this.update(), this.end());
  }
  /** Returns the flags. After this, the engine calls "pull" the next time that it could, and does not wait for the last call. */
  #poll() {
    return $prelude.engine("pollStream", this.real);
  }
  get isOpen() {
    return !!(this.#poll() & READABLE);
  }
  get wantsMore() {
    return !!(this.#poll() & WANTS_MORE);
  }
  /** A native sink takes it away in the end. */
  get hasController() {
    return !!(this.#poll() & HAS_CONTROLLER);
  }
  /** Whether something in the engine has locked or disturbed the stream. */
  get isInUse() {
    return !(this.#shown & (LOCKED | CONSUMED)) && !!(this.#poll() & (LOCKED | DISTURBED) & ~this.#shown);
  }
  update() {
    const source = this.#source;
    if (source.hasMoved) return;
    const isLocked = source.lock || source.isHeld;
    const flags = (source.isDisturbed ? DISTURBED : 0) | (isLocked ? LOCKED : 0) | (source.isConsumed ? CONSUMED : 0);
    if (flags !== this.#shown) $prelude.engine("showUseOfStream", this.real, (this.#shown = flags));
  }
  /** Unless it has to stay. */
  takeQueue() {
    const source = this.#source;
    if (this.#isOfFeed || source.state !== OPEN || source.isLocked) return;
    [source.outlet, source.hasMoved] = [this, true];
    this.pour();
    if (source.isClosing) this.close();
  }
  pour() {
    const source = this.#source;
    const { queue, hasStarted, size } = source;
    // These chunks have had their pulls.
    source.hasStarted = false;
    try {
      while (queue.items.length) (size && this.#sizes.push(queue.items[1]), this.controller.enqueue(queue.take()));
    } catch (error) {
      source.fail(error);
    }
    source.hasStarted = hasStarted;
  }
  close() {
    this.controller.close();
    if (!this.isOpen) this.#source.finish();
  }
  /** If the static stream has ended. A last chunk is only delivered after that. */
  end() {
    const { state, error } = this.#source;
    if (state === OPEN || this.#hasEnded || this.#isReading) return;
    this.#hasEnded = true;
    if (state === ERRORED) this.controller.error(error);
    else if (this.isOpen) this.controller.close();
  }
  #read() {
    const source = this.#source;
    if (!this.wantsMore || this.#lock) return;
    source.hasMoved = true;
    this.#lock = new Lock(source);
    this.#isReading = true;
    source.read(this);
  }
  resolve({ value, done }) {
    if (!done && this.isOpen) this.controller.enqueue(value);
    this.reject();
  }
  reject() {
    this.#isReading = false;
    this.end();
    react(DONE, () => ((this.#lock = this.#lock.release()), this.#read()));
  }
}

/** While static code has a writer, this locks the engine's stream. After that, the engine passes one write at a time to the sink. */
class SinkMirror {
  #sink;
  #controller;
  #writer;
  #sizes = [];
  /** A promise for each write that was in the queue already, and for the close. */
  #earlier = [];
  #started = new Deferred();
  #isAborting = false;
  #hasCaughtUp = false;
  #aborted;
  constructor(sink) {
    this.#sink = sink;
    const steps = {
      __proto__: null,
      start: controller => ((this.#controller = withFirstMembers(controller)), this.#started.promise),
      write: chunk => this.#earlier.shift() ?? sink.write(chunk),
      close: () => this.#earlier.shift() ?? (sink.hasEnded() ? sink.ending.promise : sink.close()),
      abort: () => (this.catchUp(), this.#aborted),
    };
    const strategy = strategyFor(sink.limit, sink.size, this.#sizes);
    this.real = constructInEngine(WritableStream, WritableStream, [steps, strategy]);
    if (sink.hasStarted) $prelude.engine("startWritable", this.real);
    this.#writer = withFirstMembers(callInEngine("WritableStream", "getWriter", this.real, []));
    const { signal } = this.#controller;
    signal.addEventListener("abort", () => {
      this.catchUp();
      this.#isAborting = true;
      react(DONE, () => this.catchUp());
      sink.aborter.abort(signal.reason);
    });
    upon($prelude.engine("endingOfStream", this.real), undefined, () => this.catchUp());
    const end = () => this.#writer && this.#showEnding();
    react(sink.ending.promise, end, end);
  }
  #showEnding() {
    const { state, closing, aborting, error } = this.#sink;
    if (closing || state === CLOSED) upon(this.#writer.close(), undefined, nothing);
    if (state !== OPEN && state !== CLOSED && !aborting?.isFirst) this.fail(error);
    if (aborting) ((this.#aborted = aborting.promise), upon(this.#writer.abort(error), undefined, nothing));
  }
  start() {
    this.#started.resolve();
  }
  fail(error) {
    this.#controller.error(error);
  }
  /** Gives the sink an error or an abort that has begun in the engine, which would wait for the current write to tell it. */
  catchUp() {
    const sink = this.#sink;
    if (sink.state !== OPEN || this.#hasCaughtUp) return;
    const error = $prelude.engine("errorOfWritable", this.real, OURS);
    if (error === OURS) return;
    this.#hasCaughtUp = true;
    this.#isAborting ? quietly((this.#aborted = sink.abort(error))) : sink.fail(error);
  }
  /** Unless it has to stay. What is in the queue is still written from there, and only takes its room in the engine's. */
  takeQueue() {
    const sink = this.#sink;
    if (sink.pen || sink.hasMoved) return;
    [sink.hasMoved, sink.size] = [true];
    const follow = (request, passesError) => {
      const written = new Deferred();
      (this.#earlier.push(written.promise), quietly(written.promise));
      return {
        resolve: () => (request.resolve(), written.resolve()),
        reject: error => (request.reject(error), passesError ? written.reject(error) : written.resolve()),
      };
    };
    if (sink.current && sink.current !== sink.closing) sink.current = follow(sink.current, false);
    sink.writes = sink.writes.map(request => follow(request, false));
    for (let n = 0, { length } = this.#earlier; n < length; n++) {
      this.#sizes[0] = sink.queue.items[2 * n + 1] ?? 0;
      upon(this.#writer.write(), undefined, nothing);
    }
    this.#sizes.length = 0;
    const { closing } = sink;
    if (closing) sink.closing = follow(closing, true);
    if (closing && sink.current === closing) sink.current = sink.closing;
    this.#showEnding();
    this.#writer = this.#writer.releaseLock();
  }
}

module.exports = { SourceMirror, SinkMirror };
