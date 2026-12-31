"use strict";

// New Streams API - Push Stream Implementation
//
// Creates a bonded pair of writer and async iterable for push-based streaming
// with built-in backpressure.

const { isNativeError } = require("node:util/types");
const { validateAbortSignal, validateInteger } = require("internal/validators");

const { drainableProtocol, kSyncWriteAccepted, kSyncWriteAcceptedOnFalse } = require("internal/streams/iter/types");

const {
  kPushDefaultHWM,
  kResolvedPromise,
  clampHWM,
  onSignalAbort,
  toUint8Array,
  convertChunks,
  parsePullArgs,
  validateBackpressure,
} = require("internal/streams/iter/utils");

const { pull: pullWithTransforms } = require("internal/streams/iter/pull");

const { RingBuffer } = require("internal/streams/iter/ringbuffer");

const PromiseWithResolvers = Promise.withResolvers.bind(Promise);
const SymbolAsyncDispose = Symbol.asyncDispose;
const SymbolAsyncIterator: typeof Symbol.asyncIterator = Symbol.asyncIterator;
const SymbolDispose = Symbol.dispose;

function isError(e) {
  return isNativeError(e) || e instanceof Error;
}

// =============================================================================
// PushQueue - Internal Queue with Chunk-Based Backpressure
// =============================================================================

interface PushOptions {
  __proto__?: null;
  highWaterMark?: number;
  backpressure?: string;
  signal?: AbortSignal;
}

interface PendingDrain {
  __proto__?: null;
  resolve: (canWrite: boolean) => void;
  reject: (reason: unknown) => void;
}

interface PendingEnd {
  __proto__?: null;
  promise: Promise<number>;
  resolve: (bytesWritten: number) => void;
  reject: (reason: unknown) => void;
}

interface PendingWrite {
  __proto__?: null;
  chunks: Uint8Array[];
  resolve: () => void;
  reject: (reason: unknown) => void;
}

type ReadResult = IteratorResult<Uint8Array[], undefined> & { __proto__?: null };

interface PendingRead {
  __proto__?: null;
  resolve: (result: ReadResult) => void;
  reject: (reason: unknown) => void;
}

class PushQueue {
  /** Buffered chunks (each slot is from one write/writev call) */
  #slots = new RingBuffer<Uint8Array[]>();
  /** Pending writes waiting for buffer space */
  #pendingWrites = new RingBuffer<PendingWrite>();
  /** Pending reads waiting for data */
  #pendingReads = new RingBuffer<PendingRead>();
  /** Pending drains waiting for backpressure to clear */
  #pendingDrains: PendingDrain[] = [];
  /** Writer state: 'open' | 'closing' | 'closed' | 'errored' */
  #writerState = "open";
  /** Consumer state: 'active' | 'returned' | 'thrown' */
  #consumerState = "active";
  /** Error that closed the stream */
  #error = null;
  /** Total bytes written */
  #bytesWritten = 0;
  /** Pending end promise (resolves when consumer drains past end sentinel) */
  #pendingEnd: PendingEnd | null = null;

  /** Configuration */
  #highWaterMark: number;
  #backpressure: string;
  #signal: AbortSignal | undefined;
  #abortHandler: (() => void) | undefined;

  constructor(options: PushOptions = { __proto__: null }) {
    const { highWaterMark = kPushDefaultHWM, backpressure = "strict", signal } = options;
    validateInteger(highWaterMark, "options.highWaterMark");
    validateBackpressure(backpressure);
    if (signal !== undefined) {
      validateAbortSignal(signal, "options.signal");
    }
    this.#highWaterMark = clampHWM(highWaterMark);
    this.#backpressure = backpressure;
    this.#signal = signal;
    this.#abortHandler = undefined;

    if (this.#signal) {
      this.#abortHandler = () => {
        this.fail(isError(this.#signal!.reason) ? this.#signal!.reason : $makeAbortError("Aborted"));
      };
      onSignalAbort(this.#signal, this.#abortHandler);
    }
  }

  // ===========================================================================
  // Writer Methods
  // ===========================================================================

  /**
   * Get slots available before hitting highWaterMark.
   * Returns null if writer is closed/errored or consumer has terminated.
   * @returns {number | null}
   */
  get desiredSize() {
    if (this.#writerState !== "open" || this.#consumerState !== "active") {
      return null;
    }
    return Math.max(0, this.#highWaterMark - this.#slots.length);
  }

  /**
   * Check if a sync write would be accepted.
   * @returns {boolean}
   */
  canWriteSync() {
    if (this.#writerState !== "open") return false;
    if (this.#consumerState !== "active") return false;
    if (
      (this.#backpressure === "strict" || this.#backpressure === "block") &&
      this.#slots.length >= this.#highWaterMark
    ) {
      return false;
    }
    return true;
  }

  /**
   * Write chunks synchronously if possible.
   * Returns true if write completed, false if buffer is full.
   * @returns {boolean}
   */
  writeSync(chunks: Uint8Array[]) {
    if (this.#writerState !== "open") return false;
    if (this.#consumerState !== "active") return false;

    if (this.#slots.length >= this.#highWaterMark) {
      switch (this.#backpressure) {
        case "strict":
          return false;
        case "block":
          return false;
        case "drop-oldest":
          if (this.#slots.length > 0) {
            this.#slots.shift();
          }
          break;
        case "drop-newest":
          // Discard this write, but return true
          for (let i = 0; i < chunks.length; i++) {
            this.#bytesWritten += chunks[i].byteLength;
          }
          return true;
      }
    }

    this.#slots.push(chunks);
    for (let i = 0; i < chunks.length; i++) {
      this.#bytesWritten += chunks[i].byteLength;
    }

    this.#resolvePendingReads();
    return true;
  }

  /**
   * Write chunks asynchronously.
   * If signal is provided, a write blocked on backpressure will reject
   * immediately when the signal fires. The cancelled write is removed from
   * pendingWrites so it does not occupy a slot. The queue itself is NOT put
   * into an error state - this is per-operation cancellation, not terminal
   * failure.
   * @returns {Promise<void>}
   */
  async writeAsync(chunks: Uint8Array[], signal?: AbortSignal) {
    // Check writer state before signal (spec order: state, then signal)
    if (this.#writerState === "closed") {
      throw $ERR_INVALID_STATE_TypeError("Writer is closed");
    }
    if (this.#writerState === "closing") {
      throw $ERR_INVALID_STATE_TypeError("Writer is closing");
    }
    if (this.#writerState === "errored") {
      throw this.#error;
    }
    if (this.#consumerState !== "active") {
      throw this.#consumerState === "thrown" && this.#error
        ? this.#error
        : $ERR_INVALID_STATE_TypeError("Stream closed by consumer");
    }

    // Check for pre-aborted signal (after state checks per spec)
    signal?.throwIfAborted();

    // Try sync first
    if (this.writeSync(chunks)) {
      return;
    }

    // Buffer is full
    switch (this.#backpressure) {
      case "strict":
        if (this.#pendingWrites.length >= this.#highWaterMark) {
          throw $ERR_INVALID_STATE_RangeError(
            "Backpressure violation: too many pending writes. " + "Await each write() call to respect backpressure.",
          );
        }
        return this.#createPendingWrite(chunks, signal);
      case "block":
        return this.#createPendingWrite(chunks, signal);
      default:
        throw $ERR_INVALID_STATE("Unexpected: writeSync should have handled non-strict policy");
    }
  }

  /**
   * Create a pending write promise, optionally racing against a signal.
   * If the signal fires, the entry is removed from pendingWrites and the
   * promise rejects. Signal listeners are cleaned up on normal resolution.
   * @returns {Promise<void>}
   */
  #createPendingWrite(chunks: Uint8Array[], signal?: AbortSignal) {
    const { promise, resolve, reject } = PromiseWithResolvers<void>();
    const entry: PendingWrite = { __proto__: null, chunks, resolve, reject };
    this.#pendingWrites.push(entry);

    if (signal) {
      const onAbort = () => {
        // Remove from queue so it doesn't occupy a slot
        const idx = this.#pendingWrites.indexOf(entry);
        if (idx !== -1) this.#pendingWrites.removeAt(idx);
        reject(signal.reason ?? $makeAbortError("Aborted"));
      };

      // Wrap resolve/reject to clean up signal listener
      entry.resolve = function () {
        signal.removeEventListener("abort", onAbort);
        resolve();
      };
      entry.reject = function (reason) {
        signal.removeEventListener("abort", onAbort);
        reject(reason);
      };

      signal.addEventListener("abort", onAbort, { __proto__: null, once: true });
    }

    return promise;
  }

  /**
   * Signal end of stream. Returns total bytes written.
   * @returns {number}
   */
  end() {
    if (this.#writerState === "errored") {
      return -2; // Signal to reject with stored error
    }
    if (this.#writerState === "closing") {
      return -3; // Signal to PushWriter: wait for drain to complete
    }
    if (this.#writerState === "closed") {
      return this.#bytesWritten; // Idempotent
    }

    this.#cleanup();
    this.#rejectPendingWrites($ERR_INVALID_STATE_TypeError("Writer closed"));
    this.#resolvePendingDrains(false);

    // If buffer is empty, close immediately
    if (this.#slots.length === 0) {
      this.#writerState = "closed";
      this.#resolvePendingReads();
      return this.#bytesWritten;
    }

    // Buffer has data: transition to closing, defer completion until drained
    this.#writerState = "closing";
    return -3; // Signal to PushWriter: create deferred end promise
  }

  /**
   * Called by the read path when the consumer has drained all data while
   * the writer is in the 'closing' state. Transitions to 'closed' and
   * resolves the pending end promise.
   */
  endDrained() {
    if (this.#writerState !== "closing") return;
    this.#writerState = "closed";
    if (this.#pendingEnd) {
      this.#pendingEnd.resolve(this.#bytesWritten);
      this.#pendingEnd = null;
    }
  }

  /**
   * Put queue into terminal error state.
   * No-op if errored or closed (fully drained).
   * If closing (draining), short-circuits the drain.
   */
  fail(reason?) {
    if (this.#writerState === "errored" || this.#writerState === "closed") {
      return;
    }

    const wasClosing = this.#writerState === "closing";
    this.#writerState = "errored";
    this.#error = reason ?? $ERR_INVALID_STATE("Failed");
    this.#cleanup();
    this.#rejectPendingReads(this.#error);
    this.#rejectPendingDrains(this.#error);

    if (wasClosing) {
      // Short-circuit the graceful drain: reject the pending end promise
      if (this.#pendingEnd) {
        this.#pendingEnd.reject(this.#error);
        this.#pendingEnd = null;
      }
    } else {
      this.#rejectPendingWrites(this.#error);
    }
  }

  get totalBytesWritten() {
    return this.#bytesWritten;
  }

  get error() {
    return this.#error;
  }

  get backpressurePolicy() {
    return this.#backpressure;
  }

  get writerState() {
    return this.#writerState;
  }

  get pendingEndPromise() {
    return this.#pendingEnd?.promise ?? null;
  }

  setPendingEnd(pending: PendingEnd) {
    this.#pendingEnd = pending;
  }

  /**
   * Force-enqueue chunks into the slots buffer, bypassing capacity checks.
   * Used by PushWriter.writeSync() for 'block' policy where the data is
   * accepted but false is returned as a backpressure signal.
   */
  forceEnqueue(chunks: Uint8Array[]) {
    this.#slots.push(chunks);
    for (let i = 0; i < chunks.length; i++) {
      this.#bytesWritten += chunks[i].byteLength;
    }
    this.#resolvePendingReads();
  }

  /**
   * Wait for backpressure to clear (desiredSize > 0).
   * @returns {Promise<void>}
   */
  waitForDrain() {
    const { promise, resolve, reject } = PromiseWithResolvers<boolean>();
    this.#pendingDrains.push({ __proto__: null, resolve, reject });
    return promise;
  }

  // ===========================================================================
  // Consumer Methods
  // ===========================================================================

  async read(): Promise<ReadResult> {
    // If there's data in the buffer, return it immediately
    if (this.#slots.length > 0) {
      const result = this.#drain();
      this.#resolvePendingWrites();
      // After draining, check if writer was closing and buffer is now empty
      if (this.#writerState === "closing" && this.#slots.length === 0) {
        this.endDrained();
      }
      return { __proto__: null, value: result, done: false };
    }

    // Buffer empty and writer closing = drain complete
    if (this.#writerState === "closing") {
      this.endDrained();
      return { __proto__: null, value: undefined, done: true };
    }

    if (this.#writerState === "closed") {
      return { __proto__: null, value: undefined, done: true };
    }

    if (this.#writerState === "errored" && this.#error) {
      throw this.#error;
    }

    const { promise, resolve, reject } = PromiseWithResolvers<IteratorResult<Uint8Array[], undefined>>();
    this.#pendingReads.push({ __proto__: null, resolve, reject });
    return promise;
  }

  consumerReturn() {
    if (this.#consumerState !== "active") return;
    this.#consumerState = "returned";
    this.#cleanup();
    this.#resolvePendingReads();
    this.#rejectPendingWrites($ERR_INVALID_STATE_TypeError("Stream closed by consumer"));
    // If closing, reject the pending end promise
    if (this.#writerState === "closing" && this.#pendingEnd) {
      this.#pendingEnd.reject($ERR_INVALID_STATE_TypeError("Stream closed by consumer"));
      this.#pendingEnd = null;
    }
    // Resolve pending drains with false - no more data will be consumed
    this.#resolvePendingDrains(false);
  }

  consumerThrow(error) {
    if (this.#consumerState !== "active") return;
    this.#consumerState = "thrown";
    this.#error = error;
    this.#cleanup();
    this.#rejectPendingReads(error);
    this.#rejectPendingWrites(error);
    if (this.#writerState === "closing" && this.#pendingEnd) {
      this.#pendingEnd.reject(error);
      this.#pendingEnd = null;
    }
    // Reject pending drains - the consumer errored
    this.#rejectPendingDrains(error);
  }

  // ===========================================================================
  // Private Methods
  // ===========================================================================

  #drain() {
    if (this.#slots.length === 1) {
      return this.#slots.shift()!;
    }

    const result: Uint8Array[] = [];
    for (let i = 0; i < this.#slots.length; i++) {
      const slot = this.#slots.get(i)!;
      for (let j = 0; j < slot.length; j++) {
        result.push(slot[j]);
      }
    }
    this.#slots.clear();
    return result;
  }

  #resolvePendingReads() {
    while (this.#pendingReads.length > 0) {
      if (this.#slots.length > 0) {
        const pending = this.#pendingReads.shift()!;
        const result = this.#drain();
        this.#resolvePendingWrites();
        pending.resolve({ __proto__: null, value: result, done: false });
      } else if (this.#writerState === "closing" && this.#slots.length === 0) {
        this.endDrained();
        const pending = this.#pendingReads.shift()!;
        pending.resolve({ __proto__: null, value: undefined, done: true });
      } else if (this.#writerState === "closed") {
        const pending = this.#pendingReads.shift()!;
        pending.resolve({ __proto__: null, value: undefined, done: true });
      } else if (this.#writerState === "errored" && this.#error) {
        const pending = this.#pendingReads.shift()!;
        pending.reject(this.#error);
      } else if (this.#consumerState === "returned") {
        const pending = this.#pendingReads.shift()!;
        pending.resolve({ __proto__: null, done: true, value: undefined });
      } else {
        break;
      }
    }
  }

  #resolvePendingWrites() {
    while (this.#pendingWrites.length > 0 && this.#slots.length < this.#highWaterMark) {
      const pending = this.#pendingWrites.shift()!;
      this.#slots.push(pending.chunks);
      for (let i = 0; i < pending.chunks.length; i++) {
        this.#bytesWritten += pending.chunks[i].byteLength;
      }
      pending.resolve();
    }

    if (this.#slots.length < this.#highWaterMark) {
      this.#resolvePendingDrains(true);
    }
  }

  #resolvePendingDrains(canWrite) {
    const drains = this.#pendingDrains;
    this.#pendingDrains = [];
    for (let i = 0; i < drains.length; i++) {
      drains[i].resolve(canWrite);
    }
  }

  #rejectPendingDrains(error) {
    const drains = this.#pendingDrains;
    this.#pendingDrains = [];
    for (let i = 0; i < drains.length; i++) {
      drains[i].reject(error);
    }
  }

  #rejectPendingReads(error) {
    while (this.#pendingReads.length > 0) {
      this.#pendingReads.shift()!.reject(error);
    }
  }

  #rejectPendingWrites(error) {
    while (this.#pendingWrites.length > 0) {
      this.#pendingWrites.shift()!.reject(error);
    }
  }

  #cleanup() {
    if (this.#signal && this.#abortHandler) {
      this.#signal.removeEventListener("abort", this.#abortHandler);
      this.#abortHandler = undefined;
    }
  }
}

// =============================================================================
// PushWriter Implementation
// =============================================================================

const checkWriter = USES_THREADS
  ? (writer: PushWriter) =>
      require("internal/threads").checkCallerOrRelease(
        writer,
        "A Writer",
        (it, refusal) => it.desiredSize === null || it.fail(refusal),
      )
  : (undefined as never);

class PushWriter {
  #queue: PushQueue;
  #syncWriteAccepted = false;

  constructor(queue: PushQueue) {
    if (USES_THREADS) require("internal/threads").keepWriter(this);
    this.#queue = queue;
  }

  [kSyncWriteAccepted]() {
    return this.#syncWriteAccepted;
  }

  [drainableProtocol]() {
    if (USES_THREADS) checkWriter(this);
    const desired = this.desiredSize;
    if (desired === null) return null;
    if (desired > 0) return Promise.resolve(true);
    return this.#queue.waitForDrain();
  }

  get desiredSize() {
    return this.#queue.desiredSize;
  }

  get [kSyncWriteAcceptedOnFalse]() {
    return this.#queue.backpressurePolicy === "block";
  }

  write(chunk, options) {
    if (USES_THREADS) checkWriter(this);
    if (!options?.signal && this.#queue.canWriteSync()) {
      const bytes = toUint8Array(chunk);
      this.#queue.writeSync([bytes]);
      return kResolvedPromise;
    }
    const bytes = toUint8Array(chunk);
    return this.#queue.writeAsync([bytes], options?.signal);
  }

  writev(chunks, options) {
    if (USES_THREADS) checkWriter(this);
    if (!Array.isArray(chunks)) {
      throw $ERR_INVALID_ARG_TYPE("chunks", "Array", chunks);
    }
    if (!options?.signal && this.#queue.canWriteSync()) {
      const bytes = convertChunks(chunks);
      this.#queue.writeSync(bytes);
      return kResolvedPromise;
    }
    const bytes = convertChunks(chunks);
    return this.#queue.writeAsync(bytes, options?.signal);
  }

  writeSync(chunk) {
    if (USES_THREADS) checkWriter(this);
    this.#syncWriteAccepted = false;
    const bytes = toUint8Array(chunk);
    const result = this.#queue.writeSync([bytes]);
    if (!result && this.#queue.backpressurePolicy === "block" && this.#queue.desiredSize === 0) {
      // Block policy: force-enqueue and return false as backpressure signal.
      // Data IS accepted; false tells caller to slow down.
      this.#queue.forceEnqueue([bytes]);
      this.#syncWriteAccepted = true;
      return false;
    }
    this.#syncWriteAccepted = result;
    return result;
  }

  writevSync(chunks) {
    if (USES_THREADS) checkWriter(this);
    this.#syncWriteAccepted = false;
    if (!Array.isArray(chunks)) {
      throw $ERR_INVALID_ARG_TYPE("chunks", "Array", chunks);
    }
    const bytes = convertChunks(chunks);
    const result = this.#queue.writeSync(bytes);
    if (!result && this.#queue.backpressurePolicy === "block" && this.#queue.desiredSize === 0) {
      this.#queue.forceEnqueue(bytes);
      this.#syncWriteAccepted = true;
      return false;
    }
    this.#syncWriteAccepted = result;
    return result;
  }

  end(_options) {
    if (USES_THREADS) checkWriter(this);
    const result = this.#queue.end();
    if (result === -2) {
      // Errored: reject with stored error
      return Promise.reject(this.#queue.error);
    }
    if (result === -3) {
      // Closing: buffer has data, create deferred promise that resolves
      // when consumer drains past the end sentinel
      const pendingEndPromise = this.#queue.pendingEndPromise;
      if (pendingEndPromise !== null) {
        return pendingEndPromise;
      }
      const { promise, resolve, reject } = PromiseWithResolvers<number>();
      this.#queue.setPendingEnd({ __proto__: null, promise, resolve, reject });
      return promise;
    }
    // >= 0: byte count (immediate close or idempotent)
    return Promise.resolve(result);
  }

  endSync() {
    if (USES_THREADS) checkWriter(this);
    const result = this.#queue.end();
    if (result === -2) return -1; // Errored
    if (result === -3) return -1; // Buffer not empty, can't wait
    return result;
  }

  fail(reason?) {
    if (USES_THREADS) checkWriter(this);
    this.#queue.fail(reason);
  }

  [SymbolAsyncDispose]() {
    if (USES_THREADS) checkWriter(this);
    const state = this.#queue.writerState;
    if (state === "closing") {
      // Wait for graceful drain
      return this.#queue.pendingEndPromise ?? Promise.resolve();
    }
    if (state === "open") {
      this.fail();
    }
    return Promise.resolve();
  }

  [SymbolDispose]() {
    this.fail();
  }
}

// =============================================================================
// Readable Implementation
// =============================================================================

function createReadable(queue: PushQueue) {
  // A reader is not refused: once its Thread has ended, a transform can resume it on any other.
  const threads = USES_THREADS ? require("internal/threads") : (undefined as never);
  if (USES_THREADS) threads.keepToThisThread(queue);
  return {
    __proto__: null,
    [SymbolAsyncIterator]() {
      return {
        __proto__: null,
        async next() {
          if (USES_THREADS && threads.refusesThisThread(queue)) await threads.returnToThreadOf(queue);
          return queue.read();
        },
        async return(): Promise<ReadResult> {
          if (USES_THREADS && threads.refusesThisThread(queue)) await threads.returnToThreadOf(queue);
          queue.consumerReturn();
          return { __proto__: null, value: undefined, done: true };
        },
        async throw(error: unknown): Promise<ReadResult> {
          if (USES_THREADS && threads.refusesThisThread(queue)) await threads.returnToThreadOf(queue);
          queue.consumerThrow(error);
          return { __proto__: null, value: undefined, done: true };
        },
      };
    },
  };
}

// =============================================================================
// Stream.push() Factory
// =============================================================================

function parseArgs(args) {
  const result = parsePullArgs(args);
  // PushQueue constructor requires a non-undefined options object.
  if (result.options === undefined) {
    result.options = { __proto__: null };
  }
  return result;
}

/**
 * Create a push stream with optional transforms.
 * @param {...(Function|object)} args - Transforms, then options (optional)
 * @returns {{ writer: Writer, readable: AsyncIterable<Uint8Array[]> }}
 */
function push(...args) {
  const { transforms, options } = parseArgs(args);

  const queue = new PushQueue(options);
  const writer = new PushWriter(queue);
  const rawReadable = createReadable(queue);

  // Apply transforms lazily if provided
  let readable: AsyncIterable<Uint8Array[]>;
  if (transforms.length > 0) {
    const signal = options.signal;
    if (signal) {
      readable = pullWithTransforms(rawReadable, ...transforms, { __proto__: null, signal });
    } else {
      readable = pullWithTransforms(rawReadable, ...transforms);
    }
  } else {
    readable = rawReadable;
  }

  return { __proto__: null, writer, readable };
}

export default {
  push,
};
