// The stream of a FileReader, as the native source in BunStreamSource.cpp.

const { FileReader } = require("./fileReader");
const { nothing, callInEngine } = require("./interfaces");
const { OPEN, DONE, react, promiseOf, Deferred } = require("./readable");

const later = f => react(DONE, f);

/** Gives the source of an unread stream a reader, which "start" then starts. */
class FileStream {
  #source;
  #closer = [false];
  /** The promise of a pull, until its chunk has been enqueued. */
  #awaited;
  /** Only that of Bun.stdin does. Another may have been dropped, and cannot be collected while it waits for input. */
  readsWhileUnlocked = false;
  constructor(source, feed) {
    [this.#source, this.reader] = [source, new FileReader(feed)];
  }
  start() {
    const [source, { reader }] = [this.#source, this];
    reader.start();
    reader.onClose = () => later(() => later(this.#close));
    reader.offer = chunk => {
      if (!source.lock?.requests.length) return false;
      (source.enqueue(chunk), this.#noteReads());
      return ((source.pullsAgain = false), true);
    };
    source.onPull = () => this.#pull();
    source.onCancel = () => (reader.cancel(), DONE);
    source.onCancel.statusOfFile = () => reader.statusOfFile();
    source.onLock = () => reader.setFlowing(true);
    // A mirror locks it for each read.
    source.onRelease = () =>
      source.mirror || (reader.noteRelease(), this.readsWhileUnlocked || reader.setFlowing(false));
    const { read } = source;
    source.read = request => (reader.noteReads(true), read.call(source, request), this.#noteReads());
    source.start();
  }
  #noteReads() {
    this.reader.noteReads(this.#source.lock?.requests.length > 0);
  }
  #close = () => this.#source.close();
  #fail = error => this.#source.fail(error);
  #pull() {
    let result;
    try {
      const drained = this.reader.drain();
      if (drained) return (this.#source.enqueue(drained), this.#noteReads(), DONE);
      result = this.reader.pull(undefined, this.#closer);
    } catch (error) {
      return Promise.reject(error);
    }
    if (!$isPromise(result)) return (this.#take(result), DONE);
    return (react(result, this.#takeAwaited, this.#fail), (this.#awaited = result));
  }
  #takeAwaited = chunk => {
    if (this.#awaited) ((this.#awaited = undefined), this.#take(chunk));
  };
  #take(chunk) {
    if (!chunk) return later(this.#close);
    (this.#source.enqueue(chunk), this.#noteReads());
    if (this.#closer[0]) later(this.#close);
  }

  /**
   * A native stream of the engine's, which goes on where this one is. A mirror would not tell the reader of its locks.
   * Undefined if those no longer matter.
   */
  handOver() {
    const [source, { reader }] = [this.#source, this];
    if (source.state !== OPEN || source.isHeld || source.isConsumed || reader.isDone) return;
    const real = source.feed?.makeReal() ?? reader.realRest().stream();
    const lock = () => callInEngine("ReadableStream", "getReader", real, []);
    const realReader = source.feed ? undefined : lock();
    const [state, awaited] = this.#awaited ? $prelude.stateOfPromise(this.#awaited) : [];
    const chunks = [...source.queue.items.filter((_, n) => n % 2 === 0), state === 1 && awaited, reader.drain()];
    (source.queue.clear(), (this.#awaited = undefined));
    source.onPull = () => new Deferred().promise;
    const successor = $prelude.engine("continueStream", real, source.isDisturbed, ...chunks.filter(Boolean));
    if (source.lock) this.#serveLock(real, reader.isReleased ? (realReader.releaseLock(), lock()) : realReader);
    else (realReader?.releaseLock(), this.#move(real));
    return (reader.passTo(successor), real);
  }
  #move(real) {
    const source = this.#source;
    source.hasMoved = true;
    const end = error => (error ? source.fail(error) : source.finish());
    if (source.isWatched) __annotations.engineCall("node:stream", "finished", real, end);
  }
  /** Until its lock is released, the source passes all on to that reader of the engine's. */
  #serveLock(real, realReader) {
    const source = this.#source;
    let lastRead = DONE;
    const fail = error => source.lock && source.fail(error);
    source.read = request => {
      source.isDisturbed = true;
      react(
        (lastRead = promiseOf(realReader.read())),
        ({ value, done }) => (done && source.finish(), request.resolve({ value, done })),
        error => (fail(error), request.reject(error)),
      );
    };
    source.onCancel = reason => promiseOf(realReader.cancel(reason));
    source.onRelease = () => (realReader.releaseLock(), this.#move(real));
    source.lock.requests.splice(0).forEach(source.read);
    // The engine's stream closes before its last chunk is here.
    react(promiseOf(realReader.closed), () => react(lastRead, () => source.finish(), nothing), fail);
  }
}

module.exports = { FileStream };
