// ReadableStream, by the steps of the standard and of src/jsc/bindings/webcore/streams.
// The types "bytes" and "direct" are in bytestreams.js and direct.js, and what reads a whole stream is in consumers.js and drain.js.
// Spelled: ReadableStream|WebStream|\b(to|from)Web\b|stream/web

// prettier-ignore
const { IN_ENGINE, OURS, nothing, amended, constructInEngine, callInEngine, readInEngine, asInterface, asBareInterface, listStatics, inspectsAs, hide,
  codedTypeError, invalidState, isDictionary, enforcedSize, isListFull, checkGrowth, withOwnProperties } = require("./interfaces");

const upon = (promise, fulfilled, rejected) => $prelude.promiseThen.call(promise, fulfilled, rejected);
/** The same, if nothing needs the result. */
const react = (promise, fulfilled, rejected) =>
  void ($sys.tryReact(promise, fulfilled, rejected) || upon(promise, fulfilled, rejected));
const resolvePromise = (promise, x) => void ($sys.tryFulfill(promise, x) || $prelude.resolvePromise(promise, x));
/** As Promise.withResolvers, but with methods, which is far cheaper. */
class Deferred {
  promise = $sys.pendingPromise();
  #isOpen = true;
  resolve(value) {
    if (this.#isOpen) ((this.#isOpen = false), resolvePromise(this.promise, value));
  }
  reject(error) {
    if (this.#isOpen) ((this.#isOpen = false), $prelude.rejectPromise(this.promise, error));
  }
}
const DONE = Promise.resolve();
const promiseOf = x => ($isObject(x) ? new Promise(resolve => resolve(x)) : Promise.resolve(x));
/** A static promise for one of either tier. Otherwise undefined. */
const asPromise = x => (x instanceof Promise ? ($prelude.isHost(x) ? promiseOf(x) : x) : undefined);
const quietly = promise => react(promise, undefined, nothing);
/** Calls a function in the asynchronous context of a stream, if that has one. */
function callIn(context, f, self, args) {
  const outer = $sys.context();
  try {
    return ($sys.setContext(context ?? outer), Reflect.apply(f, self, args));
  } finally {
    $sys.setContext(outer);
  }
}
/** For the result of "pull", "write" and "close", where Bun saves the two jobs that the standard spends on a promise. */
const samePromise = x => ($prelude.isHost(x) ? promiseOf(x) : Promise.resolve(x));
/** As callIn, with the outcome as a promise. */
function attempt(context, f, self, args, convert = promiseOf) {
  try {
    const result = f && callIn(context, f, self, args);
    return $isObject(result) ? convert(result) : DONE;
  } catch (error) {
    return Promise.reject(error);
  }
}
const doNothing = () => DONE;
/** Calls a method of a source, a sink or a transformer, and returns a promise. */
function algorithm(f, self, convert) {
  const context = $sys.context();
  return f ? (...args) => attempt(context, f, self, args, convert) : doNothing;
}
let linkDepth = 0;
/** For a step from one stream to another. A long chain of those goes on in a microtask, to spare the stack. */
function linked(step) {
  if (linkDepth > 64) return react(DONE, step);
  try {
    (linkDepth++, step());
  } finally {
    linkDepth--;
  }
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
      this.#made = $sys.pendingPromise();
      if (!this.isPending) this.#deliver();
    }
    return this.#made;
  }
  get isWatched() {
    return !!this.#made;
  }
  #deliver() {
    const promise = this.#made;
    if (!promise) return;
    this.#error ? (quietly(promise), $prelude.rejectPromise(promise, this.#error())) : resolvePromise(promise);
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
  /** Bun keeps two places free. */
  checkGrowth() {
    checkGrowth((this.items.length >> 1) + 2, 16);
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
  /** A download has it while it is still open, if the first read is going to fail. */
  error;
  lock;
  queue = new Queue();
  #ending;
  #isDisturbed = false;
  #isHeld = false;
  /** As a body. It stays locked. */
  isConsumed = false;
  isClosing = false;
  hasStarted = false;
  isPulling = false;
  pullsAgain = false;
  /**
   * What a lazy stream is of, until it has a reader. It has "open(source)" and "cancel(reason)", and it may have
   * "lift()" for all of it as a Part or as bytes, "read(how)" for a promise of all of it, and "makeReal()" for the engine's own stream.
   */
  feed;
  #hadFeed = false;
  /**
   * What it reads from, if that has "showFailure()", which fails the stream now if a read would only find a failure later.
   * It may have "noteWrite()", for when Bun.write has taken the stream from a Response that "fetch" has made.
   */
  origin;
  /** Those of contents.js. */
  facts = 0;
  /** See streamMirrors.js. */
  mirror;
  /** The same, once that has the queue. */
  outlet;
  #hasMoved = false;
  /** See fileStream.js. */
  fileStream;
  onLock;
  /** The output of a process. */
  isOfChild = false;
  /** For when the last of that is in the queue. */
  onComplete;
  isCloneOfChild = false;
  onRelease;
  /** A reader may wait for that without ever reading. */
  onWaitForEnd;
  /** Both functions return promises. */
  constructor(pull, cancel, limit, size) {
    this.onPull = pull;
    this.onCancel = cancel;
    this.limit = limit;
    this.size = size;
  }
  start(result) {
    const begin = () => ((this.hasStarted = true), this.pull());
    $isObject(result) ? react(promiseOf(result), begin, error => this.fail(error)) : react(DONE, begin);
    return this;
  }
  takeFeed() {
    const { feed } = this;
    return ((this.#hadFeed = true), (this.feed = undefined), feed);
  }
  get isOfFeed() {
    return this.#hadFeed || !!this.feed;
  }
  /** The engine has the stream, and this is at most the state of what fills it. */
  get hasMoved() {
    return this.#hasMoved || (!!this.mirror && (this.#hasMoved = this.mirror.isInUse));
  }
  set hasMoved(hasMoved) {
    this.#hasMoved = hasMoved;
  }
  get isDisturbed() {
    return this.#isDisturbed;
  }
  set isDisturbed(isDisturbed) {
    if (isDisturbed !== this.#isDisturbed) ((this.#isDisturbed = isDisturbed), this.mirror?.update());
  }
  /** Something other than a reader has locked it. */
  get isHeld() {
    return this.#isHeld;
  }
  set isHeld(isHeld) {
    ((this.#isHeld = isHeld), this.mirror?.update());
  }
  get ending() {
    if (this.#ending) return this.#ending;
    this.#ending = new Outcome();
    return this.state === OPEN ? this.#ending : this.#ending.settle(this.state === ERRORED && (() => this.error));
  }
  get isLocked() {
    return !!this.lock || this.#isHeld || this.isConsumed || !!this.outlet;
  }
  get isOfBytes() {
    return false;
  }
  /** The underlying source of a stream of the type "direct" that nothing has read. */
  get direct() {
    return undefined;
  }
  markConsumed() {
    this.#isDisturbed = this.isConsumed = true;
    this.mirror?.update();
  }
  get desiredSize() {
    if (this.outlet) return this.outlet.desiredSize;
    return this.state === OPEN ? this.limit - this.queue.total : this.state === CLOSED ? 0 : null;
  }
  accepts() {
    return !this.isClosing && this.state === OPEN && (!this.outlet || this.outlet.isOpen);
  }
  wantsMore() {
    if (this.outlet) return this.outlet.wantsMore && this.hasStarted;
    return this.hasStarted && this.accepts() && (this.lock?.requests.length > 0 || this.limit > this.queue.total);
  }
  #pulled;
  #failed;
  pull() {
    if (!this.wantsMore()) return;
    if (this.isPulling) return void (this.pullsAgain = true);
    this.isPulling = true;
    this.#pulled ??= () => {
      this.isPulling = false;
      if (this.pullsAgain) ((this.pullsAgain = false), this.pull());
    };
    react(this.onPull(), this.#pulled, (this.#failed ??= error => this.fail(error)));
  }
  enqueue(chunk) {
    if (!this.accepts()) return;
    if (this.lock?.requests.length) this.lock.requests.shift().resolve({ value: chunk, done: false });
    else
      try {
        const { size, outlet } = this;
        if (outlet?.hasRoom) return outlet.controller.enqueue(chunk);
        this.queue.checkGrowth();
        this.queue.add(chunk, size ? +size(chunk) : 1);
        // That function may have given the stream to the engine.
        this.outlet?.pour();
      } catch (error) {
        throw (this.fail(error), error);
      }
    this.pull();
  }
  close() {
    if (!this.accepts()) return;
    this.isClosing = true;
    if (this.outlet) this.outlet.close();
    else if (!this.queue.items.length) this.finish();
  }
  /** Closes it at once, if it is open. */
  finish() {
    if (this.state === OPEN) this.#end(CLOSED);
  }
  get isWatched() {
    return !!this.#ending;
  }
  fail(error) {
    if (this.state === OPEN) ((this.error = error), this.#end(ERRORED, () => error));
  }
  #end(state, makeError) {
    const { lock } = this;
    this.state = state;
    this.onPull = this.onCancel = this.size = this.feed = this.origin = undefined;
    (this.queue.clear(), this.#ending?.settle(makeError), lock?.closed.settle(makeError), this.mirror?.end());
    if (!lock?.requests.length || (lock.isBYOB && state === CLOSED)) return;
    for (const request of lock.requests.splice(0)) this.answerEnded(request);
  }
  answerEnded(request) {
    this.state === CLOSED ? request.resolve({ value: undefined, done: true }) : request.reject(this.error);
  }
  cancel(reason) {
    this.isDisturbed = true;
    if (this.state !== OPEN)
      return this.state === CLOSED || this.hasFailedToOpen ? Promise.resolve() : Promise.reject(this.error);
    const { onCancel, feed } = this;
    this.#end(CLOSED);
    if (this.lock?.isBYOB) for (const request of this.lock.requests.splice(0)) this.answerEnded(request);
    return upon((feed ? feed.cancel(reason) : onCancel(reason)) ?? DONE, nothing);
  }
  /** The request has "resolve" and "reject". */
  read(request) {
    if (!this.#isDisturbed) this.isDisturbed = true;
    if (this.state !== OPEN) return this.answerEnded(request);
    if (!this.queue.items.length) return (this.lock.requests.push(request), this.pull());
    request.resolve({ value: this.takeChunk(), done: false });
  }
  takeChunk() {
    const chunk = this.queue.take();
    return (this.isClosing && !this.queue.items.length ? this.finish() : this.pull(), chunk);
  }
  /** Adds the whole queue to the list, and returns the size that it had. */
  takeChunks(list) {
    const { items, total } = this.queue;
    for (let n = 0; n < items.length; n += 2) list.push(items[n]);
    this.queue.clear();
    if (this.isClosing) this.finish();
    else if (this.limit > total) this.pull();
    return total;
  }
}
/** The state of a reader. */
class Lock {
  requests = [];
  closed = new Outcome();
  /** The promise of an iterator's latest call. */
  latestTurn;
  constructor(source, isBYOB = false) {
    if (source.isLocked) throw invalidState("ReadableStream is locked");
    if (source.feed) openFeed(source);
    this.isBYOB = isBYOB;
    (this.source = source).lock = this;
    (source.onLock?.(), source.mirror?.update());
    if (source.state !== OPEN) this.closed.settle(source.state === ERRORED && (() => source.error));
  }
  read() {
    const { source } = this;
    if (source.queue.items.length)
      return ((source.isDisturbed ||= true), Promise.resolve({ value: source.takeChunk(), done: false }));
    if (this.requests.length && this.isCrowded()) return Promise.reject(new RangeError("Out of memory"));
    const request = new Deferred();
    return (source.read(request), request.promise);
  }
  /** Bun keeps a place free, but not the first read of a direct stream among the others. */
  isCrowded() {
    return isListFull(this.requests.length + (this.source.gather ? 0 : 1), 8);
  }
  /** The result, or a promise of it. */
  readMany() {
    const { source } = this;
    source.isDisturbed = true;
    if (source.state === ERRORED) throw source.error;
    if (source.state === CLOSED) return { value: [], size: 0, done: true };
    const withRest = value => ({ value, size: this.source ? source.takeChunks(value) : 1, done: false });
    if (source.queue.items.length) return withRest([]);
    return upon(this.read(), step => (step.done ? { value: [], size: 0, done: true } : withRest([step.value])));
  }
  release() {
    const { source } = this;
    if (!source) return;
    source.onRelease?.();
    this.source = source.lock = undefined;
    (source.mirror?.update(), source.mirror?.takeQueue());
    this.closed = this.closed.settle(readerReleased);
    if (!this.requests.length) return;
    const error = invalidState("Releasing reader");
    for (const request of this.requests.splice(0)) request.reject(error);
  }
}
const readerReleased = () => invalidState("Reader released");
function openFeed(source) {
  try {
    source.takeFeed().open(source);
  } catch (error) {
    source.isDisturbed = source.hasFailedToOpen = true;
    throw (source.fail(error), error);
  }
}
const streamOf = source => new ReadableStream(OURS, source);
function lazySource(feed, facts = 0) {
  const source = new Source(doNothing, doNothing, 1);
  return ((source.feed = feed), (source.facts = facts), source);
}
function emptySource() {
  const source = lazySource();
  return (source.finish(), source);
}
const refusal = what => Promise.reject(invalidState(what));

/** Locks a stream of the engine, and reads it when this is read. */
class EngineSource extends Source {
  #reader;
  constructor(stream) {
    const reader = $prelude.engine("withFirstMembers", callInEngine("ReadableStream", "getReader", stream, []));
    super(undefined, async reason => reader.cancel(reason), 0);
    this.#reader = reader;
  }
  /** What takes the chunks may use it instead, and has them a job sooner. */
  get readerInEngine() {
    return this.#reader;
  }
  #take = ({ value, done }) => ((this.isPulling = false), done ? this.close() : this.enqueue(value));
  #fail = error => this.fail(error);
  pull() {
    if (this.isPulling || !this.lock?.requests.length) return;
    this.isPulling = true;
    upon(this.#reader.read(), this.#take, this.#fail);
  }
}
/** Of a stream of either tier. */
const sourceOf = stream => $readableStateOf(stream, true) ?? new EngineSource(stream);
/** What the two branches of a stream of any type do about cancellation and errors. */
class Fork {
  #cancelled = new Deferred();
  #reasons = [undefined, undefined];
  #left = 2;
  branches;
  constructor(source, isOfClones) {
    [this.source, this.lock, this.isOfClones] = [source, new Lock(source), isOfClones];
  }
  cancel(n, reason) {
    const { source } = this;
    this.#reasons[n] = reason;
    if (!--this.#left) linked(() => this.#cancelled.resolve(source.cancel(this.#reasons)));
    // Bun needs no branches for a body that it has in full. It reads further ahead, so waiting could hang where it does not.
    return this.#left && this.isOfClones ? DONE : this.#cancelled.promise;
  }
  settle() {
    if (this.#left) this.#cancelled.resolve();
  }
  /** Bun may have all of a child's output in one chunk. Then the first read of a branch leads it to the end, unlike here. */
  notePull() {
    const { source } = this;
    if (!source.isOfChild || source.state !== OPEN || source.onComplete) return;
    if (!this.branches.some(branch => branch.isDisturbed && branch.state === OPEN)) return;
    source.isClosing ? this.settle() : (source.onComplete = () => this.settle());
  }
  /** A branch cannot take a chunk. */
  fail(error) {
    this.branches.forEach(branch => branch.fail(error));
    upon(this.source.cancel(error), () => this.settle(), nothing);
  }
  showFailure() {
    const { source } = this;
    source.origin?.showFailure();
    if (source.state === ERRORED) this.branches.forEach(branch => branch.fail(source.error));
  }
  noteWrite() {
    if (this.isOfClones) this.source.origin?.noteWrite?.();
  }
  /** Of the present lock. */
  passErrorOn() {
    const { lock } = this;
    react(lock.closed.promise, undefined, error => {
      if (lock === this.lock) (this.branches.forEach(branch => branch.fail(error)), this.settle());
    });
  }
}
function teeOfValues(fork) {
  let [isReading, readsAgain] = [false, false];
  function resolve({ value, done }) {
    if (done) return linked(() => (branches.forEach(branch => branch.close()), fork.settle()));
    react(DONE, () => {
      readsAgain = false;
      try {
        for (const branch of branches) branch.enqueue(value);
      } catch (error) {
        return fork.fail(error);
      }
      isReading = false;
      if (readsAgain) pull();
    });
  }
  const request = { resolve, reject: nothing };
  const read = () => fork.source.read(request);
  const pull = () => (fork.notePull(), isReading ? (readsAgain = true) : ((isReading = true), linked(read)), DONE);
  const branches = [0, 1].map(n => new Source(pull, reason => fork.cancel(n, reason), 1).start());
  return branches;
}
/** The branches get those facts. Only the clones of a body stay native. */
function tee(source, facts, isForBody = false) {
  // Whether Bun has all of a child's output by now depends on the timing.
  const clonesChild = isForBody && (source.isOfChild || source.isCloneOfChild);
  const fork = new Fork(source, clonesChild || (!!facts && !!(facts & require("./contents").NATIVE_STREAM)));
  fork.branches = source.isOfBytes ? source.branches(fork) : teeOfValues(fork);
  fork.passErrorOn();
  if (source.origin) fork.branches.forEach(branch => (branch.origin = fork));
  return fork.branches.map(branch => ((branch.facts = facts), (branch.isCloneOfChild = clonesChild), streamOf(branch)));
}

function makeRealStream() {
  const source = $readableStateOf(this);
  // A chunk in the queue may lead back to the stream.
  if (!source || source.mirror) return mirrorOf(this).real;
  source.feed?.showFailure?.();
  // That of a pipe is handed over even if it is watched. Behind a mirror, the engine's sinks would not see the start of a slice.
  if (!source.isLocked && source.feed?.needsReader?.()) source.feed.useReader(source);
  const continued = source.fileStream?.handOver();
  if (continued) return withOwnProperties(amended(continued, source.facts), this);
  const moved = !source.isLocked && !source.isWatched && source.feed?.makeReal?.();
  const real = moved || (source.mirror = new (require("./streamMirrors").SourceMirror)(source)).real;
  source.hasMoved = !!moved;
  const finish = () => {
    if (source.facts) amended(real, source.facts);
    else if (source.isOfChild || source.isCloneOfChild) $prelude.engine("markAsBody", real);
    return withOwnProperties(real, this, () => source.hasMoved || source.mirror.takeQueue());
  };
  // The content is gone from here. If a request throws, the next crossing does the rest.
  if (moved) $prelude.crossesAs(this, finish);
  return (finish(), source.mirror?.takeQueue(true), real);
}
let mirrorOf, movedSourceOf;

/** The text is for the error. */
function callbackOf(f, owner, key) {
  if (f === undefined || typeof f === "function") return f;
  throw new TypeError(`The ${owner}'s '${key}' property must be a function`);
}
function validLimit(limit) {
  if (limit >= 0) return limit;
  // This throws.
  constructInEngine(ReadableStream, ReadableStream, [undefined, { highWaterMark: limit }]);
}
function resultOfIterator(result) {
  if ($isObject(result)) return result;
  throw new TypeError("Iterator result interface is not an object.");
}
/** The standard's AsyncFromSyncIterator. */
class AsyncFromSync {
  #iterator;
  #next;
  constructor(iterator, next) {
    [this.#iterator, this.#next] = [iterator, next];
  }
  next() {
    return this.#step(this.#next, [], true);
  }
  return(value) {
    try {
      const close = this.#iterator.return;
      return close == null ? Promise.resolve({ value, done: true }) : this.#step(close, [value], false);
    } catch (error) {
      return Promise.reject(error);
    }
  }
  #step(f, args, closesOnFailure) {
    try {
      const { done, value } = resultOfIterator(Reflect.apply(f, this.#iterator, args));
      const fail = error => {
        try {
          if (closesOnFailure && !done) this.#iterator.return?.();
        } catch {}
        throw error;
      };
      return upon(samePromise(value), value => ({ value, done }), fail);
    } catch (error) {
      return Promise.reject(error);
    }
  }
}
const NO_MEMBERS = { __proto__: null };
class ReadableStream {
  #source;
  constructor(given = NO_MEMBERS, rules) {
    if (given === OURS) return ((this.#source = rules), $prelude.crossesAs(this, makeRealStream));
    if (!$isObject(given)) throw new TypeError("ReadableStream constructor takes an object as first argument");
    if (!isDictionary(rules))
      throw new TypeError("ReadableStream constructor takes an object as second argument, if any");
    const mark = rules?.highWaterMark;
    const limit = mark === undefined ? mark : +mark;
    const size = callbackOf(rules?.size, "queuing strategy", "size");
    const room = given.autoAllocateChunkSize;
    const chunkSize = room === undefined ? room : enforcedSize(room);
    const cancel = callbackOf(given.cancel, "underlying source", "cancel");
    const pull = callbackOf(given.pull, "underlying source", "pull");
    const start = callbackOf(given.start, "underlying source", "start");
    const named = given.type;
    const type = named === undefined ? named : `${named}`;
    $prelude.crossesAs(this, makeRealStream);
    if (type === "direct") {
      const close = callbackOf(given.close, "underlying source", "close");
      return void (this.#source = require("./direct").directSource(given, pull, cancel, close, limit));
    }
    const context = $sys.context();
    const onPull = pull ? () => attempt(context, pull, given, [controller], samePromise) : doNothing;
    let controller;
    if (type === undefined) {
      this.#source = new Source(onPull, algorithm(cancel, given), validLimit(limit ?? 1), size);
      controller = new ReadableStreamDefaultController(OURS, this.#source);
    } else if (type === "bytes") {
      if (size) throw new RangeError("The queuing strategy of a readable byte stream cannot have a size function");
      validLimit(limit ?? 0);
      if (chunkSize === 0) throw new TypeError("autoAllocateChunkSize must be greater than 0");
      const { ByteSource, ReadableByteStreamController } = require("./bytestreams");
      this.#source = new ByteSource(onPull, algorithm(cancel, given), limit ?? 0, chunkSize);
      controller = new ReadableByteStreamController(OURS, this.#source);
    } else
      throw new TypeError(
        `'${type}' is not a valid underlying source 'type'; expected "bytes", "direct", or undefined`,
      );
    this.#source.start(start && Reflect.apply(start, given, [controller]));
  }
  static from(items) {
    const asynchronous = $asyncIteratorForCaller(items);
    const method = asynchronous ?? $iteratorForCaller(items);
    if (typeof method !== "function") return $prelude.original("ReadableStream").from(items);
    const iterator = Reflect.apply(method, items, []);
    if (!$isObject(iterator)) throw invalidState("The iterator method must return an object");
    const next = $nextForCaller(iterator);
    const own = asynchronous ? iterator : new AsyncFromSync(iterator, next);
    function step(f, args, take) {
      try {
        const result = Reflect.apply(f, own, args);
        return upon(promiseOf(args.length ? result : resultOfIterator(result)), take);
      } catch (error) {
        return Promise.reject(error);
      }
    }
    function checked(name, result) {
      if ($isObject(result)) return result;
      throw new TypeError(`The promise returned by the async iterator's ${name}() method must fulfill with an object`);
    }
    const take = result => (checked("next", result).done ? source.close() : source.enqueue(result.value));
    function cancel(reason) {
      const close = own.return;
      if (close == null) return;
      if (typeof close !== "function") throw new TypeError("The async iterator's return property must be callable");
      return step(close, [reason], result => void checked("return", result));
    }
    const onCancel = reason => attempt(undefined, cancel, undefined, [reason], samePromise);
    const source = new Source(() => step(asynchronous ? next : own.next, [], take), onCancel, 0);
    return streamOf(source.start());
  }
  get locked() {
    return this.#source.isLocked;
  }
  cancel(reason = undefined) {
    return this.#source.isLocked ? refusal("ReadableStream is locked") : this.#source.cancel(reason);
  }
  getReader(options = undefined) {
    if (!isDictionary(options)) return IN_ENGINE;
    const mode = options?.mode;
    if (mode === undefined) return new ReadableStreamDefaultReader(this);
    return `${mode}` === "byob" ? new (require("./bytestreams").ReadableStreamBYOBReader)(this) : IN_ENGINE;
  }
  pipeThrough(pair, options = undefined) {
    const readable = pair?.readable;
    const piped =
      $inheritsReadableStream(readable) && require("./writable").pipe(this.#source, pair.writable, options, true);
    return piped ? (quietly(piped), readable) : IN_ENGINE;
  }
  pipeTo(writable, options = undefined) {
    try {
      return require("./writable").pipe(this.#source, writable, options) ?? IN_ENGINE;
    } catch (error) {
      return Promise.reject(error);
    }
  }
  tee() {
    const { facts } = this.#source;
    return tee(this.#source, facts && facts & ~require("./contents").NATIVE_STREAM);
  }
  values(options = undefined) {
    if (!isDictionary(options)) return IN_ENGINE;
    const staysOpen = !!options?.preventCancel;
    return this.#source.hasMoved ? IN_ENGINE : new Chunks(staysOpen, new Lock(this.#source));
  }
  blob() {
    return require("./consumers").consume(this.#source, "blob");
  }
  bytes() {
    return require("./consumers").consume(this.#source, "bytes");
  }
  json() {
    return require("./consumers").consume(this.#source, "json");
  }
  text() {
    return require("./consumers").consume(this.#source, "text");
  }
  static {
    mirrorOf = o => o.#source.mirror;
    movedSourceOf = o => (#source in o ? o.#source : undefined);
    $hasReadableBrand = o => $isObject(o) && #source in o;
    $readableStateOf = (o, isToLock) => {
      const source = $isObject(o) && #source in o ? o.#source : undefined;
      return !source?.hasMoved || (isToLock && source.outlet?.returnQueue()) ? source : undefined;
    };
    listStatics(asInterface(this, $readableStateOf), "from");
    hide(this.prototype, Symbol.asyncIterator, this.prototype.values);
    const forNode = {
      readable: source => source.state === OPEN,
      errored: source => source.state === ERRORED,
      disturbed: source => source.isDisturbed,
    };
    for (const [name, read] of Object.entries(forNode)) {
      const key = Symbol.for(`nodejs.stream.${name}`);
      Object.defineProperty(this.prototype, key, {
        get() {
          const source = $readableStateOf(this);
          return source
            ? read(source)
            : $inheritsReadableStream(this)
              ? readInEngine("ReadableStream", key, this)
              : undefined;
        },
        configurable: true,
      });
    }
    inspectsAs(this, (o, source = $readableStateOf(o)) => {
      const state = ["readable", "closed", "errored"][source?.state];
      return source && { locked: source.isLocked, state, supportsBYOB: source.isOfBytes };
    });
  }
}

const CONTROLLER = "ReadableStreamDefaultController";
class ReadableStreamDefaultController {
  #source;
  constructor(key = undefined, source) {
    if (key !== OURS) return constructInEngine(ReadableStreamDefaultController, new.target, []);
    this.#source = source;
  }
  get desiredSize() {
    return $isObject(this) && #source in this
      ? this.#source.desiredSize
      : readInEngine(CONTROLLER, "desiredSize", this);
  }
  close() {
    $isObject(this) && #source in this ? stillOpen(this.#source).close() : callInEngine(CONTROLLER, "close", this, []);
  }
  enqueue(chunk = undefined) {
    if ($isObject(this) && #source in this) stillOpen(this.#source).enqueue(chunk);
    else callInEngine(CONTROLLER, "enqueue", this, [chunk]);
  }
  error(error = undefined) {
    $isObject(this) && #source in this ? this.#source.fail(error) : callInEngine(CONTROLLER, "error", this, [error]);
  }
  static {
    inspectsAs(asBareInterface(this), o => $isObject(o) && #source in o && {});
  }
}
function stillOpen(source) {
  if (source.accepts()) return source;
  throw invalidState("Controller is already closed");
}

const READER = "ReadableStreamDefaultReader";
const detached = () => refusal("The reader is not attached to a stream");
const dataOfLock = (lock, stream, key) => ({
  stream: lock.source && stream,
  [key]: lock.requests.length,
  close: lock.closed.promise,
});
class ReadableStreamDefaultReader {
  #lock;
  #stream;
  constructor(stream) {
    const source = $readableStateOf(stream, true);
    if (!source) return constructInEngine(ReadableStreamDefaultReader, new.target, [stream]);
    this.#lock = new Lock(source);
    this.#stream = stream;
  }
  get closed() {
    if (!($isObject(this) && #lock in this)) return readInEngine(READER, "closed", this);
    return (this.#lock.source?.onWaitForEnd?.(), this.#lock.closed.promise);
  }
  cancel(reason = undefined) {
    if (!($isObject(this) && #lock in this)) return callInEngine(READER, "cancel", this, [reason]);
    return this.#lock.source?.cancel(reason) ?? detached();
  }
  read() {
    if (!($isObject(this) && #lock in this)) return callInEngine(READER, "read", this, []);
    return this.#lock.source ? this.#lock.read() : detached();
  }
  readMany() {
    if (!($isObject(this) && #lock in this)) return callInEngine(READER, "readMany", this, []);
    if (!this.#lock.source) throw invalidState("The reader is not attached to a stream");
    return this.#lock.readMany();
  }
  releaseLock() {
    if (!($isObject(this) && #lock in this)) return callInEngine(READER, "releaseLock", this, []);
    this.#stream = this.#lock.release();
  }
  static {
    inspectsAs(
      asBareInterface(this),
      o => $isObject(o) && #lock in o && dataOfLock(o.#lock, o.#stream, "readRequests"),
    );
  }
}

const ITERATOR = "ReadableStreamAsyncIterator";
const isPending = promise => !!promise && !$prelude.stateOfPromise(promise)[0];
/** Calls of an iterator wait for each other. */
const afterLatestTurn = (lock, step) => (lock.latestTurn = upon(lock.latestTurn, step, step));
/** A read of an iterator. */
class Turn {
  promise = $sys.pendingPromise();
  constructor(lock) {
    this.lock = lock;
    // The read may run a "pull" that calls the iterator.
    if (!isPending(lock.latestTurn)) lock.latestTurn = this.promise;
    lock.source.read(this);
  }
  resolve(step) {
    if (step.done) this.lock.release();
    react(DONE, () => resolvePromise(this.#end(), step));
  }
  reject(error) {
    this.lock.release();
    react(DONE, () => $prelude.rejectPromise(this.#end(), error));
  }
  #end() {
    if (this.lock.latestTurn === this.promise) this.lock.latestTurn = undefined;
    return this.promise;
  }
}
const notAnIterator = method =>
  Promise.reject(codedTypeError("ERR_INVALID_THIS", `Can only call ${ITERATOR}.${method} on instances of ${ITERATOR}`));
class Chunks {
  #staysOpen;
  #lock;
  constructor(staysOpen, lock) {
    [this.#staysOpen, this.#lock] = [staysOpen, lock];
  }
  next() {
    if (!($isObject(this) && #lock in this)) return notAnIterator("next");
    const lock = this.#lock;
    return isPending(lock.latestTurn) ? afterLatestTurn(lock, () => readNext(lock)) : readNext(lock);
  }
  return(value) {
    if (!($isObject(this) && #lock in this)) return notAnIterator("return");
    const [lock, result] = [this.#lock, { value, done: true }];
    const close = () => {
      if (!lock.source) return Promise.resolve(result);
      const cancelled = this.#staysOpen ? DONE : lock.source.cancel(value);
      return (lock.release(), upon(cancelled, () => result));
    };
    return isPending(lock.latestTurn) ? afterLatestTurn(lock, close) : (lock.latestTurn = close());
  }
}
const readNext = lock => (lock.source ? new Turn(lock).promise : Promise.resolve({ value: undefined, done: true }));
delete Chunks.prototype.constructor;
for (const key of ["next", "return"]) Object.defineProperty(Chunks.prototype, key, { enumerable: true });
Object.setPrototypeOf(Chunks.prototype, Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype));

const drain = (source, sink) => require("./drain").drain(source, sink);

$provide("ReadableStream", ReadableStream);
$provide("ReadableStreamDefaultController", ReadableStreamDefaultController);
$provide("ReadableStreamDefaultReader", ReadableStreamDefaultReader);
// prettier-ignore
module.exports = { OPEN, CLOSED, ERRORED, DONE, upon, react, Deferred, promiseOf, samePromise, asPromise, quietly, callIn, attempt, algorithm, doNothing, linked, areCallbacks, strategyOf, refusal,
  detached, dataOfLock, Outcome, Queue, Source, Lock, ReadableStream, streamOf, movedSourceOf, sourceOf, lazySource, emptySource, openFeed, tee, drain };
