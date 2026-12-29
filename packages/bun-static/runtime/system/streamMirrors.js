// The engine's streams for static ones. The engine has the locks and the queues, so that its native readers and writers
// get each chunk when they would without this tier. The sources, the sinks and the timing of their steps stay here.

const { nothing } = require("./interfaces");
const { OPEN, CLOSED, ERRORED, DONE, upon, react, Deferred, quietly, Lock } = require("./readable");

/** As StaticStreamFlag in WebStreamsExports.cpp. */
const [DISTURBED, LOCKED, CONSUMED, READABLE, WANTS_MORE, HAS_CONTROLLER, FAILING, IDLE, FULL, READ_WHOLE] = [
  1, 2, 4, 8, 16, 32, 64, 128, 256, 512,
];
/** A longer queue only moves back once the engine reads, since a program may take a new reader for each chunk. */
const SHORT_QUEUE = 16;
/** As Step in engine.js. */
const [CONTROLLER, START, CHUNK, CLOSE, ABORT, SIGNAL, ENDED, FAILED] = [0, 1, 2, 3, 4, 5, 6, 7];
/** Chunks that are in the queue already keep their sizes, which are in the list. */
const sizeFor = (size, known) => size && (chunk => (known.length ? known.shift() : weigh(size, chunk)));
/** Above 0 while the engine is about to add a chunk to a queue, which has to stay there. */
let weighings = 0;
function weigh(size, chunk) {
  weighings++;
  try {
    return +size(chunk);
  } finally {
    weighings--;
  }
}

/**
 * While static code has locked the stream, this only shows its state. Otherwise the head of the queue moves here.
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
  #isPouring = false;
  #hasEnded = false;
  /** Whether it is the body of a Response that has moved there, and that "fetch" has made. */
  isOfFetch = false;
  constructor(source) {
    this.#source = source;
    this.#isOfFeed = source.isOfFeed;
    this.real = $prelude.engine(
      "newReadable",
      this.#isOfFeed ? 0 : source.limit,
      sizeFor(source.size, this.#sizes),
      (step, value) => this.#run(step, value),
      source.state === OPEN,
      source.isOfBytes ? "bytes" : undefined,
      source.chunkSize,
    );
    if (source.origin || source.feed?.statusOfFile)
      $prelude.engine("beforeWrite", this.real, (hasTakenBody, isOnlyUse) => {
        if (isOnlyUse) return source.origin?.noteUse?.();
        return hasTakenBody
          ? this.isOfFetch && source.origin?.noteWrite?.()
          : (source.origin?.showFailure(), source.origin?.descriptor?.());
      });
    (this.#poll(), this.update(), this.end());
    // Something in the engine may wait for the end, which a download would not know of.
    const end = () => this.end();
    if (this.#isOfFeed) react(source.ending.promise, end, end);
  }
  #run(step, value) {
    const source = this.#source;
    if (step === CHUNK) this.#isOfFeed ? this.#read() : (this.takeQueue(true), source.pull());
    else if (step === CONTROLLER) this.controller = value;
    else if (step === ABORT) return source.cancel(value);
    else if (step === ENDED) source.finish();
    else if (source.state === OPEN) source.fail(value);
  }
  /** Returns the flags. After this, the engine calls "pull" the next time that it could, and does not wait for the last call. */
  #poll() {
    return $prelude.pollStream(this.real);
  }
  get isOpen() {
    return !!(this.#poll() & READABLE);
  }
  get wantsMore() {
    const { queue, isClosing } = this.#source;
    if (!(this.#poll() & WANTS_MORE)) return false;
    return this.#isOfFeed || !queue.items.length || (!isClosing && this.desiredSize > 0);
  }
  get desiredSize() {
    const size = this.controller.desiredSize;
    const { total } = this.#source.queue;
    return total && this.isOpen ? size - total : size;
  }
  /** Whether the next chunk goes straight to the engine. */
  get hasRoom() {
    return !this.#source.queue.items.length && !(this.#poll() & FULL);
  }
  /** Whether no code will see the chunks before the engine has joined them all. */
  get isReadWhole() {
    return !!(this.#poll() & READ_WHOLE);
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
  takeQueue(evenIfLong) {
    const source = this.#source;
    if (source.outlet) return this.pour();
    if (this.#isOfFeed || source.state !== OPEN || source.isLocked) return;
    if (!evenIfLong && source.queue.items.length > 2 * SHORT_QUEUE) return void this.#poll();
    [source.outlet, source.hasMoved] = [this, true];
    this.pour();
  }
  /** For static code that is about to lock the stream, so that its chunks need not cross. Returns whether it could. */
  returnQueue() {
    const source = this.#source;
    const items =
      !weighings && !this.#isPouring && source.state === OPEN && $prelude.engine("takeQueueOfStream", this.real);
    if (!items) return false;
    const { queue, isOfBytes } = source;
    const rest = queue.items;
    queue.items = [];
    for (let n = 0, { length } = items; n < length; n += 2)
      queue.add(isOfBytes ? require("./bytestreams").ownChunk(items[n]) : items[n], items[n + 1]);
    if (rest.length) queue.items = queue.items.concat(rest);
    this.#shown |= this.#poll() & DISTURBED;
    [source.outlet, source.hasMoved] = [undefined, false];
    if (this.#shown & DISTURBED) source.isDisturbed = true;
    // That code may fail first.
    return (react(DONE, () => source.hasMoved || this.takeQueue()), true);
  }
  pour() {
    const source = this.#source;
    const { queue, hasStarted, size } = source;
    if (!queue.items.length || this.#isPouring) return;
    // These chunks have had their pulls.
    [source.hasStarted, this.#isPouring] = [false, true];
    try {
      while (queue.items.length && (this.#poll() & (READABLE | FULL)) === READABLE) {
        if (size) this.#sizes[0] = queue.items[1];
        this.controller.enqueue(queue.take());
        // A chunk that a reader waits for is not weighed.
        this.#sizes.length = 0;
      }
      if (source.isClosing && !queue.items.length && this.isOpen) {
        this.#close();
        // The source could not have seen this request.
        if (source.isOfBytes && !this.isOpen) this.controller.byobRequest?.respond(0);
      }
    } catch (error) {
      source.fail(error);
    }
    [source.hasStarted, this.#isPouring] = [hasStarted, false];
  }
  /** Once all of the queue is here. */
  close() {
    this.#source.queue.items.length || this.#isPouring ? this.pour() : this.#close();
  }
  #close() {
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
  /** To call once the sink has started. */
  start;
  #isAborting = false;
  #hasCaughtUp = false;
  #aborted;
  #size;
  constructor(sink) {
    [this.#sink, this.#size] = [sink, sink.size];
    const run = (step, value) => this.#run(step, value);
    this.real = $prelude.engine("newWritable", sink.limit, sizeFor(sink.size, this.#sizes), run, sink.hasStarted);
    if (sink.pen) this.#lock();
    const end = () => this.#writer && this.#showEnding();
    react(sink.ending.promise, end, end);
  }
  #run(step, value) {
    const sink = this.#sink;
    if (step === CHUNK) return this.#earlier.shift() ?? sink.write(value);
    if (step === CLOSE) return this.#earlier.shift() ?? (sink.hasEnded() ? sink.ending.promise : sink.close());
    if (step === ABORT) return (this.catchUp(), this.#aborted);
    if (step === CONTROLLER) this.#controller = value;
    else if (step === START) this.start = value;
    else if (step === SIGNAL) this.#onSignal(value);
    else if (step === FAILED) this.catchUp();
  }
  #lock() {
    this.#writer ??= $prelude.engine("lockWritable", this.real);
  }
  #showEnding() {
    const { state, closing, aborting, error } = this.#sink;
    if (closing || state === CLOSED) upon(this.#writer.close(), undefined, nothing);
    if (state !== OPEN && state !== CLOSED && !aborting?.isFirst) this.fail(error);
    if (aborting) ((this.#aborted = aborting.promise), upon(this.#writer.abort(error), undefined, nothing));
  }
  #onSignal(reason) {
    this.catchUp();
    this.#isAborting = true;
    react(DONE, () => this.catchUp());
    $prelude.abortDespiteTimeout(this.#sink.aborter, reason, false);
  }
  fail(error) {
    this.#controller.error(error);
  }
  /** Gives the sink an error or an abort that has begun in the engine, which would wait for the current write to tell it. */
  catchUp() {
    const sink = this.#sink;
    if (sink.state !== OPEN || this.#hasCaughtUp || !($prelude.pollStream(this.real) & FAILING)) return;
    const error = $prelude.engine("errorOfWritable", this.real);
    this.#hasCaughtUp = true;
    this.#isAborting ? quietly((this.#aborted = sink.abort(error))) : sink.fail(error);
  }
  /** Unless it has to stay. What is in the queue is still written from there, and only takes its room in the engine's. */
  takeQueue() {
    const sink = this.#sink;
    if (sink.pen || sink.hasMoved) return;
    [sink.hasMoved, sink.size] = [true];
    if (!this.#writer && sink.state === OPEN && !sink.closing && !sink.queue.items.length) return;
    this.#lock();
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
    this.#writer = $prelude.engine("unlockWritable", this.#writer);
  }
  /** As for a source, but only an empty one. */
  returnQueue() {
    const sink = this.#sink;
    if (sink.state !== OPEN || sink.current || !($prelude.pollStream(this.real) & IDLE)) return false;
    this.#lock();
    [sink.hasMoved, sink.size] = [false, this.#size];
    return (react(DONE, () => this.takeQueue()), true);
  }
}

module.exports = { SourceMirror, SinkMirror };
