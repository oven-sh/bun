// The body of a request as it comes from the network, as src/runtime/webcore/ByteStream.rs. What is unread is in upload.rs.

const { NO_BYTES } = require("./contents");
const { call } = require("./serving");

/** "Demand" of exchange.rs. */
const [CHUNK, ALL, NEVER, PAUSE] = [1, 2, 3, 4];
const PIECE = 2 ** 24;
/** A chunk takes far more room than so many bytes. After too many such, those that come in one turn are joined. */
const [TINY, MAX_TINY_CHUNKS] = [32, 4096];
/** As in facts.js. */
const HEAP_SIZE = 3;
const [LARGE, CROWDED] = [2 ** 20, 2 ** 29];
const releaserOf = id => ({ release: () => $sys.uploadFree(id) });
function takeUpload(id, size) {
  const bytes = new Uint8Array(size);
  if (!$prelude.isHost(bytes)) $sys.uploadTake(id, bytes);
  else for (let at = 0; at < size; at += PIECE) bytes.set(takeUpload(id, Math.min(PIECE, size - at)), at);
  return bytes;
}

/** This is also the feed of the stream, if there is one. */
class Inflow {
  #id;
  /** A chunk that something has waited for, or the short rest of the body. There is no upload then. */
  #bytes;
  /** Of an upload that is complete, and so outlasts its exchange. */
  #finalizer;
  isDone = false;
  hasFailed = false;
  error;
  /** Of the stream. */
  source;
  /** The stream waits for a chunk. */
  #isWanted = false;
  #tinyChunks = 0;
  /** What waits for all of it, with "resolve" and "reject". */
  #gatherer;
  constructor(id) {
    this.#id = id;
  }
  push(bytes, isLast) {
    if (this.isDone) return;
    if (bytes?.length) this.#bytes = bytes;
    this.isDone = isLast;
    if (this.#gatherer) return void (isLast && this.#onComplete());
    if (this.#isWanted) return this.#deliver();
    const size = bytes ? 0 : $sys.uploadSize(this.#id);
    if (size) this.#finalizer = require("./finalizers").releaseWith(this, releaserOf(this.#id), size);
    else if (isLast && !this.#bytes && this.source && !this.source.feed) this.source.close();
  }
  fail(error) {
    if (!this.isDone) this.#failWith(error);
  }
  #failWith(error) {
    [this.hasFailed, this.error] = [true, error];
    this.cancel();
    if (this.#gatherer) this.#gatherer = void this.#gatherer.reject(error);
    else this.source?.fail(error);
  }
  /** The next request is behind the rest of the body, so that is still read. */
  cancel() {
    this.isDone = true;
    this.#bytes = this.#finalizer = void this.#finalizer?.cancel();
    $sys.uploadFree(this.#id);
    this.#demand(NEVER);
  }
  #demand(what) {
    call($sys.exchangeDemand, [this.#id, what]);
  }
  /** What has come so far. Without room for that, the body fails. */
  #take() {
    try {
      const size = this.#bytes?.length ?? $sys.uploadSize(this.#id);
      if (!size) return NO_BYTES;
      if ($prelude.isHeapNearlyFull()) throw new RangeError("Out of memory");
      const bytes = this.#bytes ?? takeUpload(this.#id, size);
      this.#bytes = this.#finalizer = void this.#finalizer?.cancel();
      return bytes;
    } catch (error) {
      this.#failWith(error);
    }
  }
  #onComplete() {
    // Stale words in the frames of the native server may keep what was made of the last body, and leave no room for this one.
    if (this.#bytes || $sys.uploadSize(this.#id) < LARGE || $sys.processFact(HEAP_SIZE) < CROWDED)
      return this.#resolve();
    this.#demand(PAUSE);
    $prelude.soon(() => (this.#demand(ALL), this.#resolve()));
  }
  #resolve() {
    const bytes = this.#take();
    if (bytes) this.#gatherer = void this.#gatherer.resolve(bytes);
  }
  #deliver() {
    const [{ source }, bytes] = [this, this.#take()];
    if (this.hasFailed) return;
    if (bytes.length) {
      this.#isWanted = false;
      if (bytes.length < TINY) this.#tinyChunks++;
      source.enqueue(bytes);
    } else if (this.#isWanted && !this.isDone) return this.#demand(source.mirror?.isReadWhole ? ALL : CHUNK);
    if (this.isDone && !this.hasFailed) source.close();
  }
  /** Gives all the bytes to "resolve", perhaps at once. */
  gather(gatherer) {
    if (this.hasFailed) return gatherer.reject(this.error);
    this.#gatherer = gatherer;
    this.isDone ? this.#resolve() : this.#demand(ALL);
  }

  open(source) {
    const { DONE, upon } = require("./readable");
    const pull = () => ((this.#isWanted = true), this.#deliver(), DONE);
    source.onPull = () =>
      this.#tinyChunks < MAX_TINY_CHUNKS ? pull() : upon(new Promise(resolve => $prelude.soon(resolve)), pull);
    source.onCancel = () => this.cancel();
    (source.start(), this.#deliver());
  }
  lift() {
    if (this.isDone && !this.hasFailed) return this.#take();
  }
  read(how) {
    const gatherer = Promise.withResolvers();
    this.gather(gatherer);
    return require("./consumers").converted(gatherer.promise, bytes =>
      require("./contents").valueOfBytes(bytes, how, true),
    );
  }
}

module.exports = { Inflow };
