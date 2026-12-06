"use strict";

// New Streams API - Broadcast
//
// Push-model multi-consumer streaming. A single writer can push data to
// multiple consumers. Each consumer has an independent cursor into a
// shared buffer.

const { broadcastProtocol, drainableProtocol } = require("internal/streams/iter/types");

const { from, isAsyncIterable, isSyncIterable } = require("internal/streams/iter/from");

const { pullWithConsumerCleanup } = require("internal/streams/iter/pull");

const {
  abortSignal,
  kMultiConsumerDefaultBudget,
  kResolvedPromise,
  convertChunks,
  createBatchEntry,
  getProtocolMethod,
  getWriterSignal,
  getMinCursor,
  onSignalAbort,
  parsePullArgs,
  toWriterUint8Array,
  validateBatchEntry,
  yieldAbortable,
  validateBudget,
} = require("internal/streams/iter/utils");
const { converters } = require("internal/streams/iter/webidl");

const { RingBuffer } = require("internal/streams/iter/ringbuffer");

type BatchEntry = import("internal/streams/iter/types").BatchEntry;
type StreamOptions = import("internal/streams/iter/types").StreamOptions;

const kCancelWriter = Symbol("kCancelWriter");
const kWrite = Symbol("kWrite");
const kEnd = Symbol("kEnd");
const kAbort = Symbol("kAbort");
const kCanWrite = Symbol("kCanWrite");
const kOnBufferDrained = Symbol("kOnBufferDrained");
const kOnEndDrained = Symbol("kOnEndDrained");
const kOnCancel = Symbol("kOnCancel");
const kPendingWriteRemoved = Symbol("kPendingWriteRemoved");
const kNoBroadcastError = Symbol("kNoBroadcastError");
const kSetFactorySignal = Symbol("kSetFactorySignal");

function raceEndWithSignal(promise, signal) {
  if (!signal) return promise;

  const { promise: aborted, reject } = Promise.withResolvers();
  const onAbort = () => reject(signal.reason);
  signal.addEventListener("abort", onAbort, { __proto__: null, once: true });
  if (signal.aborted) onAbort();

  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener("abort", onAbort));
}

// =============================================================================
// Broadcast Implementation
// =============================================================================

interface ResolvedBroadcastOptions {
  __proto__?: null;
  budget: number;
  backpressure: string;
  signal: AbortSignal | undefined;
}

interface BroadcastIteratorResult {
  __proto__?: null;
  done: boolean;
  value: Uint8Array[] | undefined;
}

interface BroadcastConsumerState {
  __proto__?: null;
  cursor: number;
  resolve: ((result: BroadcastIteratorResult) => void) | null;
  reject: ((reason: unknown) => void) | null;
  pending: Array<{
    __proto__?: null;
    resolve: (result: BroadcastIteratorResult) => void;
    reject: (reason: unknown) => void;
  }>;
  detached: boolean;
  error: unknown;
}

interface PendingDrain {
  __proto__?: null;
  resolve: (canWrite: boolean) => void;
  reject: (reason: unknown) => void;
}

interface PendingWrite {
  __proto__?: null;
  batch: BatchEntry | null;
  resolve: () => void;
  reject: (reason: unknown) => void;
}

class BroadcastImpl {
  declare [kOnBufferDrained]: (() => void) | null;
  #buffer = new RingBuffer<BatchEntry>();
  #bufferStart = 0;
  #consumers = new Set<BroadcastConsumerState>();
  #waiters = new Set<BroadcastConsumerState>(); // Consumers with pending resolve
  #ended = false;
  #error;
  #errored = false;
  #cancelled = false;
  #options: ResolvedBroadcastOptions;
  #writer: BroadcastWriter | null = null;
  #cachedMinCursor = 0;
  #cachedMinCursorConsumers = 0;
  #abortHandler;
  /** Cumulative byte size of buffered entries */
  #bufferedBytes = 0;

  constructor(options: ResolvedBroadcastOptions) {
    this.#options = options;
    this[kOnBufferDrained] = null;
    this[kOnEndDrained] = null;
    this[kOnCancel] = null;
  }

  setWriter(writer: BroadcastWriter) {
    this.#writer = writer;
  }

  [kSetFactorySignal](signal) {
    this.#abortHandler = () => this.cancel(signal.reason);
    onSignalAbort(signal, this.#abortHandler);
  }

  get backpressurePolicy() {
    return this.#options.backpressure;
  }

  get consumerCount() {
    return this.#consumers.size;
  }

  push(...args) {
    const parsed = parsePullArgs(args);
    const { transforms } = parsed;
    const options = converters.PullOptions(parsed.options, {
      __proto__: null,
      context: "options",
    });
    const { signal } = options;

    // Avoid registering a consumer that the pre-aborted pipeline will never
    // read or detach.
    if (signal?.aborted) {
      return {
        __proto__: null,
        // eslint-disable-next-line require-yield
        async *[Symbol.asyncIterator]() {
          throw signal.reason;
        },
      };
    }

    const rawConsumer = this.#createRawConsumer();

    // When transforms are present, delegate to pull() which creates its
    // own internal AbortController that follows the external signal.
    // When no transforms, return rawConsumer directly (controller elided
    // per PULL-02 optimization -- no transforms means no signal recipient).
    if (transforms.length > 0 || signal) {
      return pullWithConsumerCleanup(rawConsumer, transforms, signal);
    }
    return rawConsumer;
  }

  #createRawConsumer() {
    const state = Object.setPrototypeOf(
      {
        // Start at the oldest buffered entry so late-joining consumers
        // can read data already in the buffer.
        cursor: this.#bufferStart,
        resolve: null,
        reject: null,
        pending: [],
        detached: false,
        error: kNoBroadcastError,
      },
      null,
    );

    this.#consumers.add(state);
    if (this.#consumers.size === 1) {
      this.#cachedMinCursor = state.cursor;
      this.#cachedMinCursorConsumers = 1;
    } else if (state.cursor === this.#cachedMinCursor) {
      this.#cachedMinCursorConsumers++;
    } else {
      this.#recomputeMinCursor();
    }
    const self = this;

    const kDone = Promise.$resolve({ __proto__: null, done: true, value: undefined });

    function detach() {
      state.detached = true;
      self.#waiters.delete(state);
      if (state.resolve) {
        state.resolve({ __proto__: null, done: true, value: undefined });
      }
      self.#resolvePendingDone(state);
      if (self.#deleteConsumer(state)) {
        self.#tryTrimBuffer();
      }
      self.#notifyEndDrained();
    }

    return {
      __proto__: null,
      [Symbol.asyncIterator]() {
        return {
          __proto__: null,
          next() {
            if (state.detached) {
              const { error } = state;
              if (error !== kNoBroadcastError) {
                return Promise.$reject(error);
              }
              return kDone;
            }

            const bufferIndex = state.cursor - self.#bufferStart;
            if (bufferIndex < self.#buffer.length) {
              const chunk = self.#readEntry(self.#buffer.get(bufferIndex));
              if (chunk === null) return Promise.$reject(self.#error);
              const cursor = state.cursor;
              state.cursor++;
              if (cursor === self.#cachedMinCursor && --self.#cachedMinCursorConsumers === 0) {
                self.#tryTrimBuffer();
              }
              return Promise.$resolve({ __proto__: null, done: false, value: chunk });
            }

            if (self.#errored) {
              state.detached = true;
              state.error = self.#error;
              self.#deleteConsumer(state);
              return Promise.$reject(self.#error);
            }

            if (self.#ended || self.#cancelled) {
              detach();
              return kDone;
            }

            if (state.resolve) {
              const { promise, resolve, reject } = Promise.withResolvers();
              state.pending.push({ __proto__: null, resolve, reject });
              return promise;
            }

            const { promise, resolve, reject } = Promise.withResolvers();
            state.resolve = resolve;
            state.reject = reject;
            self.#waiters.add(state);
            return promise;
          },

          return() {
            detach();
            return kDone;
          },

          throw() {
            detach();
            return kDone;
          },
        };
      },
    };
  }

  cancel(reason?) {
    if (this.#cancelled) return;
    const hasReason = arguments.length > 0;
    this.#cancelled = true;
    this.#ended = true; // Prevents [kAbort]() from redundantly iterating consumers

    if (hasReason) {
      this.#error = reason;
      this.#errored = true;
    }

    // Reject pending writes on the writer so the pump doesn't hang
    this.#writer?.[kCancelWriter]();

    for (const consumer of this.#consumers) {
      if (consumer.resolve) {
        if (hasReason) {
          consumer.reject?.(reason);
        } else {
          consumer.resolve({ __proto__: null, done: true, value: undefined });
        }
        consumer.resolve = null;
        consumer.reject = null;
      }
      if (hasReason) {
        consumer.error = reason;
        this.#rejectPending(consumer, reason);
      } else {
        this.#resolvePendingDone(consumer);
      }
      consumer.detached = true;
    }
    this.#consumers.clear();
    this.#waiters.clear();
    this.#cachedMinCursorConsumers = 0;
    this.#cleanupFactorySignal();
    const onCancel = this[kOnCancel];
    this[kOnCancel] = null;
    onCancel?.(reason);
  }

  [Symbol.dispose]() {
    this.cancel();
  }

  // Methods accessed by BroadcastWriter via symbol keys

  [kWrite](entry) {
    if (this.#ended || this.#cancelled) return false;

    const batchSize = entry.byteLength;
    let droppedOldest = false;

    // Skip empty chunks -- zero-byte writes would accumulate infinitely
    // without ever triggering backpressure under a byte-budget model.
    if (batchSize === 0) return true;

    if (this.#bufferedBytes >= this.#options.budget) {
      switch (this.#options.backpressure) {
        case "strict":
        case "unbounded":
          return false;
        case "drop-oldest":
          droppedOldest = true;
          while (this.#bufferedBytes >= this.#options.budget && this.#buffer.length > 0) {
            const evicted = this.#buffer.shift()!;
            this.#bufferedBytes -= evicted.byteLength;
            this.#bufferStart++;
          }
          for (const consumer of this.#consumers) {
            if (consumer.cursor < this.#bufferStart) {
              this.#deleteConsumerFromMin(consumer);
              consumer.cursor = this.#bufferStart;
            }
          }
          this.#recomputeMinCursor();
          break;
        case "drop-newest":
          return true;
      }
    }

    this.#buffer.push(entry);
    this.#bufferedBytes += batchSize;
    this.#notifyConsumers();
    if (droppedOldest && this.#bufferedBytes < this.#options.budget) {
      this[kOnBufferDrained]?.();
    }
    return true;
  }

  [kEnd]() {
    if (this.#ended) return;
    this.#ended = true;

    for (const consumer of this.#consumers) {
      while (consumer.resolve) {
        const bufferIndex = consumer.cursor - this.#bufferStart;
        if (bufferIndex < this.#buffer.length) {
          const chunk = this.#readEntry(this.#buffer.get(bufferIndex));
          if (chunk === null) return;
          const cursor = consumer.cursor;
          consumer.cursor++;
          if (cursor === this.#cachedMinCursor && --this.#cachedMinCursorConsumers === 0) {
            this.#tryTrimBuffer();
          }
          consumer.resolve({ __proto__: null, done: false, value: chunk });
        } else {
          consumer.resolve({ __proto__: null, done: true, value: undefined });
          this.#resolvePendingDone(consumer);
          consumer.detached = true;
        }
        consumer.resolve = null;
        consumer.reject = null;
        if (consumer.detached && this.#deleteConsumer(consumer)) {
          this.#tryTrimBuffer();
          break;
        }
      }
    }
    this.#waiters.clear();
    this.#notifyEndDrained();
  }

  [kAbort](reason) {
    if (this.#errored) return;
    this.#errored = true;
    this.#error = reason;
    this.#ended = true;

    // Notify all waiting consumers and detach them
    for (const consumer of this.#consumers) {
      if (consumer.reject) {
        consumer.reject(reason);
        consumer.resolve = null;
        consumer.reject = null;
      }
      this.#rejectPending(consumer, reason);
      consumer.error = reason;
      consumer.detached = true;
    }
    this.#consumers.clear();
    this.#waiters.clear();
    this.#cachedMinCursorConsumers = 0;
    this.#cleanupFactorySignal();
  }

  /**
   * Check whether the slots buffer has capacity.
   * Returns null if ended/cancelled, true/false otherwise.
   * @returns {boolean | null}
   */
  [kCanWrite]() {
    if (this.#ended || this.#cancelled) return null;
    if (this.#bufferedBytes >= this.#options.budget) {
      return false;
    }
    return true;
  }

  // Private methods

  #notifyEndDrained() {
    if (this.#ended && this.#consumers.size === 0) {
      this.#cleanupFactorySignal();
      this[kOnEndDrained]?.();
    }
  }

  #cleanupFactorySignal() {
    if (this.#abortHandler !== undefined) {
      this.#options.signal!.removeEventListener("abort", this.#abortHandler);
      this.#abortHandler = undefined;
    }
  }

  #recomputeMinCursor() {
    const { minCursor, minCursorConsumers } = getMinCursor(this.#consumers, this.#bufferStart + this.#buffer.length);
    this.#cachedMinCursor = minCursor;
    this.#cachedMinCursorConsumers = minCursorConsumers;
  }

  #tryTrimBuffer() {
    // Retain buffered data for consumers that attach while none are active.
    if (this.#consumers.size === 0) return;
    if (this.#cachedMinCursorConsumers === 0) {
      this.#recomputeMinCursor();
    }
    const trimCount = this.#cachedMinCursor - this.#bufferStart;
    if (trimCount > 0) {
      for (let i = 0; i < trimCount; i++) {
        const evicted = this.#buffer.get(i)!;
        this.#bufferedBytes -= evicted.byteLength;
      }
      this.#buffer.trimFront(trimCount);
      this.#bufferStart = this.#cachedMinCursor;

      if (this[kOnBufferDrained] && this.#bufferedBytes < this.#options.budget) {
        this[kOnBufferDrained]();
      }
    }
  }

  #readEntry(entry) {
    try {
      return validateBatchEntry(entry);
    } catch (error) {
      this.#writer!.fail(error);
      if (!this.#errored) this[kAbort](error);
      this.#buffer.clear();
      this.#bufferedBytes = 0;
      return null;
    }
  }

  #notifyConsumers() {
    const waiters = this.#waiters;
    if (waiters.size === 0) return;
    // Swap out the waiters list so consumers that re-wait during
    // resolve don't get processed twice in this cycle.
    this.#waiters = new Set();
    for (const consumer of waiters) {
      if (consumer.resolve) {
        const bufferIndex = consumer.cursor - this.#bufferStart;
        if (bufferIndex < this.#buffer.length) {
          const chunk = this.#readEntry(this.#buffer.get(bufferIndex));
          if (chunk === null) return;
          const cursor = consumer.cursor;
          consumer.cursor++;
          if (cursor === this.#cachedMinCursor && --this.#cachedMinCursorConsumers === 0) {
            this.#tryTrimBuffer();
          }
          const resolve = consumer.resolve;
          consumer.resolve = null;
          consumer.reject = null;
          resolve({ __proto__: null, done: false, value: chunk });
          if (consumer.detached && this.#deleteConsumer(consumer)) {
            this.#tryTrimBuffer();
          } else if (this.#promotePending(consumer)) {
            this.#waiters.add(consumer);
          }
        } else {
          // Still waiting -- put back
          this.#waiters.add(consumer);
        }
      }
    }
  }

  #deleteConsumerFromMin(consumer) {
    if (consumer.cursor === this.#cachedMinCursor) {
      this.#cachedMinCursorConsumers--;
      return this.#cachedMinCursorConsumers === 0;
    }
    return false;
  }

  #deleteConsumer(consumer) {
    if (this.#consumers.delete(consumer)) {
      return this.#deleteConsumerFromMin(consumer);
    }
    return false;
  }

  #promotePending(consumer) {
    const next = consumer.pending.shift();
    if (next === undefined) return false;
    consumer.resolve = next.resolve;
    consumer.reject = next.reject;
    return true;
  }

  #resolvePendingDone(consumer) {
    if (consumer.resolve) {
      consumer.resolve = null;
      consumer.reject = null;
    }
    while (consumer.pending.length > 0) {
      consumer.pending.shift().resolve({ __proto__: null, done: true, value: undefined });
    }
  }

  #rejectPending(consumer, reason) {
    while (consumer.pending.length > 0) {
      consumer.pending.shift().reject(reason);
    }
  }
}

// =============================================================================
// BroadcastWriter
// =============================================================================

let getBroadcastPendingWrites: (writer: BroadcastWriter) => RingBuffer<PendingWrite>;
type RingBuffer<T> = InstanceType<typeof RingBuffer<T>>;

class BroadcastWriter {
  #broadcast: BroadcastImpl;
  #totalBytes = 0;
  #state = "open";
  #error;
  #pendingEnd;
  #pendingWrites = new RingBuffer<PendingWrite>();
  #pendingDrains: PendingDrain[] = [];

  static {
    // Used in wireBroadcastWriteSignal ensure the signal listener can be
    // constructed without closing over the chunk data, which may be large.
    getBroadcastPendingWrites = obj => obj.#pendingWrites;
  }

  constructor(broadcastImpl: BroadcastImpl) {
    this.#broadcast = broadcastImpl;

    this.#broadcast[kOnBufferDrained] = () => {
      this.#resolvePendingWrites();
      if (this.#state === "open") {
        this.#resolvePendingDrains(true);
      }
    };
    this.#broadcast[kOnEndDrained] = () => this.#endDrained();
  }

  // The drainable protocol works with Stream.ondrain to provide a notification
  // when the writer can accept more data after being backpressured.
  [drainableProtocol]() {
    const canWrite = this.canWrite;
    if (canWrite === null) return null;
    if (canWrite) return Promise.$resolve(true);
    const { promise, resolve, reject } = Promise.withResolvers<boolean>();
    this.#pendingDrains.push({ __proto__: null, resolve, reject });
    return promise;
  }

  get canWrite() {
    return this.#state === "open" ? this.#broadcast[kCanWrite]() : null;
  }

  #canUseWriteFastPath(signal) {
    return !signal && this.#state === "open" && this.#broadcast[kCanWrite]();
  }

  write(chunk, options) {
    const converted = toWriterUint8Array(chunk);
    const signal = getWriterSignal(options);
    // Fast path: no signal, writer open, buffer has space
    if (this.#canUseWriteFastPath(signal)) {
      const batch = createBatchEntry([converted]);
      this.#broadcast[kWrite](batch);
      this.#totalBytes += batch.byteLength;
      return kResolvedPromise;
    }
    return this.#writeBatchSlow(createBatchEntry([converted]), signal);
  }

  writev(chunks, options) {
    const converted = convertChunks(chunks);
    const signal = getWriterSignal(options);
    const batch = createBatchEntry(converted);
    // Fast path: no signal, writer open, buffer has space
    if (this.#canUseWriteFastPath(signal)) {
      if (this.#state === "open" && this.#broadcast[kWrite](batch)) {
        this.#totalBytes += batch.byteLength;
        return kResolvedPromise;
      }
      return this.#writeBatchSlow(batch, signal);
    }
    return this.#writeBatchSlow(batch, signal);
  }

  async #writeBatchSlow(batch, signal) {
    if (this.#state === "errored") {
      throw this.#error;
    }
    if (this.#state !== "open") {
      throw $ERR_INVALID_STATE_TypeError("Writer is closed");
    }

    signal?.throwIfAborted();

    if (this.#broadcast[kWrite](batch)) {
      this.#totalBytes += batch.byteLength;
      return;
    }

    const policy = this.#broadcast.backpressurePolicy;

    if (policy === "strict") {
      if (this.#pendingWrites.length >= 1) {
        throw $ERR_INVALID_STATE_RangeError(
          "Backpressure violation: too many pending writes. " + "Await each write() call to respect backpressure.",
        );
      }
      return this.#createPendingWrite(batch, signal);
    }

    // 'unbounded' policy
    return this.#createPendingWrite(batch, signal);
  }

  writeSync(chunk) {
    const converted = toWriterUint8Array(chunk);
    if (this.#state !== "open") return false;
    const batch = createBatchEntry([converted]);
    if (this.#broadcast[kWrite](batch)) {
      this.#totalBytes += batch.byteLength;
      return true;
    }
    return false;
  }

  writevSync(chunks) {
    const converted = convertChunks(chunks);
    if (this.#state !== "open") return false;
    const batch = createBatchEntry(converted);
    if (this.#broadcast[kWrite](batch)) {
      this.#totalBytes += batch.byteLength;
      return true;
    }
    return false;
  }

  end(options) {
    const signal = getWriterSignal(options);
    if (this.#state === "errored") return Promise.$reject(this.#error);
    if (this.#state === "closed") return Promise.$resolve(this.#totalBytes);
    if (signal?.aborted) return Promise.$reject(signal.reason);

    const endPromise = this.#getEndPromise();
    if (this.#state === "open") {
      this.#state = "closing";
      this.#resolvePendingDrains(false);
      this.#finishEndIfReady();
    }

    return raceEndWithSignal(endPromise, signal);
  }

  endSync() {
    if (this.#state === "closed") return this.#totalBytes;
    if (this.#state === "errored" || this.#state === "closing") return -1;

    this.#state = "closing";
    this.#resolvePendingDrains(false);
    this.#finishEndIfReady();
    return this.#state === "closed" ? this.#totalBytes : -1;
  }

  fail(reason?: unknown) {
    if (this.#state === "errored" || this.#state === "closed") return;
    this.#state = "errored";
    this.#error = reason;
    this.#rejectPendingWrites(reason);
    this.#rejectPendingDrains(reason);
    this.#pendingEnd?.reject(reason);
    this.#broadcast[kAbort](reason);
  }

  [Symbol.asyncDispose]() {
    if (this.#state === "closing") return this.#getEndPromise();
    this.fail();
    return Promise.$resolve();
  }

  [Symbol.dispose]() {
    this.fail();
  }

  [kCancelWriter]() {
    if (this.#state === "closed" || this.#state === "errored") return;
    this.#state = "closed";
    this.#rejectPendingWrites(new DOMException("Broadcast cancelled", "AbortError"));
    this.#resolvePendingDrains(false);
    this.#pendingEnd?.resolve(this.#totalBytes);
  }

  #getEndPromise() {
    this.#pendingEnd ??= Promise.withResolvers();
    return this.#pendingEnd.promise;
  }

  #finishEndIfReady() {
    if (this.#state === "closing" && this.#pendingWrites.length === 0) {
      this.#broadcast[kEnd]();
    }
  }

  #endDrained() {
    if (this.#state !== "closing") return;
    this.#state = "closed";
    this.#pendingEnd?.resolve(this.#totalBytes);
  }

  [kPendingWriteRemoved]() {
    this.#finishEndIfReady();
  }

  /**
   * Create a pending write promise, optionally racing against a signal.
   * If the signal fires, the entry is removed from pendingWrites and the
   * promise rejects. Signal listeners are cleaned up on normal resolution.
   * @returns {Promise<void>}
   */
  #createPendingWrite(batch, signal) {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    const entry: PendingWrite = { __proto__: null, batch, resolve, reject };
    this.#pendingWrites.push(entry);
    if (signal) {
      wireBroadcastWriteSignal(entry, signal, resolve, reject, this);
    }
    return promise;
  }

  #resolvePendingWrites() {
    while (this.#pendingWrites.length > 0 && this.#broadcast[kCanWrite]()) {
      const pending = this.#pendingWrites.shift()!;
      const batch = pending.batch!;
      try {
        validateBatchEntry(batch);
        if (this.#broadcast[kWrite](batch)) {
          this.#totalBytes += batch.byteLength;
          pending.resolve();
        } else {
          this.#pendingWrites.unshift(pending);
          break;
        }
      } catch (error) {
        pending.reject(error);
      }
    }
    this.#finishEndIfReady();
  }

  #rejectPendingWrites(error) {
    while (this.#pendingWrites.length > 0) {
      this.#pendingWrites.shift()!.reject(error);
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
}

function wireBroadcastWriteSignal(
  entry: PendingWrite,
  signal: AbortSignal,
  resolve: () => void,
  reject: (reason: unknown) => void,
  self: BroadcastWriter,
) {
  const onAbort = () => {
    const pendingWrites = getBroadcastPendingWrites(self);
    const idx = pendingWrites.indexOf(entry);
    if (idx !== -1) pendingWrites.removeAt(idx);
    entry.batch = null;
    reject(signal.reason);
    if (idx !== -1) self[kPendingWriteRemoved]();
  };
  entry.resolve = function () {
    signal.removeEventListener("abort", onAbort);
    entry.batch = null;
    resolve();
  };
  entry.reject = function (reason) {
    signal.removeEventListener("abort", onAbort);
    entry.batch = null;
    reject(reason);
  };
  signal.addEventListener("abort", onAbort, { __proto__: null, once: true });
}

// =============================================================================
// Public API
// =============================================================================

/**
 * Create a broadcast channel for push-model multi-consumer streaming.
 * @param {{ budget?: number, backpressure?: string, signal?: AbortSignal }} [options]
 * @returns {{ writer: Writer, broadcast: Broadcast }}
 */
function broadcast(options: StreamOptions = { __proto__: null }) {
  options = converters.BroadcastOptions(options, {
    __proto__: null,
    context: "options",
  });
  const { budget = kMultiConsumerDefaultBudget, backpressure = "strict", signal } = options;
  validateBudget(budget);

  const opts = {
    __proto__: null,
    budget,
    backpressure,
    signal,
  };

  const broadcastImpl = new BroadcastImpl(opts);
  const writer = new BroadcastWriter(broadcastImpl);
  broadcastImpl.setWriter(writer);

  if (signal) {
    broadcastImpl[kSetFactorySignal](signal);
  }

  return { __proto__: null, writer, broadcast: broadcastImpl };
}

const Broadcast = {
  __proto__: null,
  from(input, options) {
    const protocol = getProtocolMethod(input, broadcastProtocol);
    if (protocol !== undefined) {
      const bc = protocol.$call(input, options);
      if (bc === null || typeof bc !== "object") {
        throw $ERR_INVALID_RETURN_VALUE("an object", "[Symbol.for('Stream.broadcastProtocol')]", bc);
      }
      return bc;
    }

    const source = from(input);

    if (!isAsyncIterable(source) && !isSyncIterable(source)) {
      throw $ERR_INVALID_ARG_TYPE("input", ["Broadcastable", "AsyncIterable", "Iterable"], input);
    }

    options = converters.BroadcastOptions(options, {
      __proto__: null,
      context: "options",
    });
    const result = broadcast(options);
    const { signal } = options;
    const controller = new AbortController();
    if (signal?.aborted) {
      abortSignal(controller.signal, signal.reason);
    }
    const onCancel = reason => {
      if (!controller.signal.aborted) {
        abortSignal(controller.signal, reason);
      }
    };
    result.broadcast[kOnCancel] = onCancel;

    const pump = async () => {
      const w = result.writer;
      try {
        if (isAsyncIterable(source)) {
          for await (const chunks of yieldAbortable(source, controller.signal)) {
            controller.signal.throwIfAborted();
            if ($isJSArray(chunks)) {
              if (!w.writevSync(chunks)) {
                await w.writev(chunks, signal ? { signal } : undefined);
              }
            } else if (!w.writeSync(chunks as Uint8Array | string)) {
              await w.write(chunks as Uint8Array | string, signal ? { signal } : undefined);
            }
          }
        } else if (isSyncIterable(source)) {
          for (const chunks of source as Iterable<unknown>) {
            controller.signal.throwIfAborted();
            if ($isJSArray(chunks)) {
              if (!w.writevSync(chunks)) {
                await w.writev(chunks, signal ? { signal } : undefined);
              }
            } else if (!w.writeSync(chunks as Uint8Array | string)) {
              await w.write(chunks as Uint8Array | string, signal ? { signal } : undefined);
            }
          }
        }
        if (w.endSync() < 0) {
          await w.end(signal ? { signal } : undefined);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          w.fail(error);
        }
      } finally {
        const bc = result.broadcast;
        if (bc[kOnCancel] === onCancel) {
          bc[kOnCancel] = null;
        }
      }
    };

    const pumpPromise = pump().$then(undefined, undefined);
    $pokePromiseAsHandled(pumpPromise);

    return result;
  },
};

export default {
  Broadcast,
  broadcast,
};
