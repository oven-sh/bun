"use strict";

// New Streams API - Share
//
// Pull-model multi-consumer streaming. Shares a single source among
// multiple consumers with explicit buffering.

const { shareProtocol, shareSyncProtocol } = require("internal/streams/iter/types");

const { from, fromSync, isAsyncIterable, isSyncIterable } = require("internal/streams/iter/from");

const { pull: pullWithTransforms, pullSync: pullSyncWithTransforms } = require("internal/streams/iter/pull");

const {
  kMultiConsumerDefaultHWM,
  clampHWM,
  getMinCursor,
  hasProtocol,
  onSignalAbort,
  wrapError,
  parsePullArgs,
  validateBackpressure,
} = require("internal/streams/iter/utils");

const { RingBuffer } = require("internal/streams/iter/ringbuffer");

const { validateAbortSignal, validateInteger, validateObject } = require("internal/validators");

// =============================================================================
// Async Share Implementation
// =============================================================================

interface ShareOptions {
  __proto__?: null;
  highWaterMark?: number;
  backpressure?: string;
  signal?: AbortSignal;
}

interface ResolvedShareOptions {
  __proto__?: null;
  highWaterMark: number;
  backpressure: string;
  signal?: AbortSignal;
}

interface ShareIteratorResult {
  __proto__?: null;
  done: boolean;
  value: unknown;
}

interface ShareConsumerState {
  __proto__?: null;
  cursor: number;
  resolve: ((result: ShareIteratorResult) => void) | null;
  reject: ((reason: unknown) => void) | null;
  detached: boolean;
  pendingNext: Promise<unknown>;
}

interface ShareSourceIterator {
  __proto__?: null;
  next(): Promise<IteratorResult<unknown>>;
  return?(): Promise<IteratorResult<unknown>>;
}

interface SyncShareConsumerState {
  __proto__?: null;
  cursor: number;
  detached: boolean;
}

class ShareImpl {
  #source: AsyncIterable<unknown> | Iterable<unknown>;
  #options: ResolvedShareOptions;
  #buffer = new RingBuffer();
  #bufferStart = 0;
  #consumers = new Set<ShareConsumerState>();
  #sourceIterator: ShareSourceIterator | null = null;
  #sourceExhausted = false;
  #sourceError: unknown = null;
  #cancelled = false;
  #pulling = false;
  #pullWaiters: (() => void)[] = [];
  #cachedMinCursor = 0;
  #cachedMinCursorConsumers = 0;

  constructor(source, options: ResolvedShareOptions) {
    if (USES_THREADS) require("internal/threads").keepToThisThread(this);
    this.#source = source;
    this.#options = options;
  }

  get consumerCount() {
    return this.#consumers.size;
  }

  get bufferSize() {
    return this.#buffer.length;
  }

  pull(...args) {
    if (USES_THREADS) require("internal/threads").checkOwnerOrCancel(this, "A share");
    const { transforms, options } = parsePullArgs(args);
    const rawConsumer = this.#createRawConsumer();

    if (transforms.length > 0) {
      if (options) {
        return pullWithTransforms(rawConsumer, ...transforms, options);
      }
      return pullWithTransforms(rawConsumer, ...transforms);
    }
    return rawConsumer;
  }

  #createRawConsumer() {
    const state: ShareConsumerState = {
      __proto__: null,
      cursor: this.#bufferStart,
      resolve: null,
      reject: null,
      detached: false,
      pendingNext: Promise.resolve(),
    };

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

    return {
      __proto__: null,
      [Symbol.asyncIterator]() {
        const getNext = async () => {
          if (self.#sourceError) {
            state.detached = true;
            self.#consumers.delete(state);
            throw self.#sourceError;
          }

          // Loop until we get data, source is exhausted, or
          // consumer is detached. Multiple consumers may be woken
          // after a single pull - those that find no data at their
          // cursor must re-pull rather than terminating prematurely.
          for (;;) {
            if (state.detached) {
              if (self.#sourceError) throw self.#sourceError;
              return { __proto__: null, done: true, value: undefined };
            }

            if (self.#cancelled) {
              state.detached = true;
              self.#deleteConsumer(state);
              return { __proto__: null, done: true, value: undefined };
            }

            // Check if data is available in buffer
            const bufferIndex = state.cursor - self.#bufferStart;
            if (bufferIndex < self.#buffer.length) {
              const chunk = self.#buffer.get(bufferIndex);
              const cursor = state.cursor;
              state.cursor++;
              if (cursor === self.#cachedMinCursor && --self.#cachedMinCursorConsumers === 0) {
                self.#tryTrimBuffer();
              }
              return { __proto__: null, done: false, value: chunk };
            }

            if (self.#sourceExhausted) {
              state.detached = true;
              self.#deleteConsumer(state);
              if (self.#sourceError) throw self.#sourceError;
              return { __proto__: null, done: true, value: undefined };
            }

            // Need to pull from source - check buffer limit
            const canPull = await self.#waitForBufferSpace();
            if (!canPull) {
              state.detached = true;
              self.#deleteConsumer(state);
              if (self.#sourceError) throw self.#sourceError;
              return { __proto__: null, done: true, value: undefined };
            }

            await self.#pullFromSource();
          }
        };

        return {
          __proto__: null,
          next() {
            if (USES_THREADS) require("internal/threads").checkOwnerOrCancel(self, "A share");
            const next = state.pendingNext.then(getNext, getNext);
            state.pendingNext = next.then(undefined, () => {});
            return next;
          },

          async return() {
            if (USES_THREADS) require("internal/threads").checkOwnerOrCancel(self, "A share");
            state.detached = true;
            state.resolve = null;
            state.reject = null;
            if (self.#deleteConsumer(state)) {
              self.#tryTrimBuffer();
            }
            return { __proto__: null, done: true, value: undefined };
          },

          async throw() {
            if (USES_THREADS) require("internal/threads").checkOwnerOrCancel(self, "A share");
            state.detached = true;
            state.resolve = null;
            state.reject = null;
            if (self.#deleteConsumer(state)) {
              self.#tryTrimBuffer();
            }
            return { __proto__: null, done: true, value: undefined };
          },
        };
      },
    };
  }

  cancel(reason?) {
    if (USES_THREADS) require("internal/threads").checkOwnerOrCancel(this, "A share");
    if (this.#cancelled) return;
    this.#cancelled = true;

    if (reason !== undefined) {
      this.#sourceError = reason;
    }

    if (this.#sourceIterator?.return) {
      this.#sourceIterator.return().then(undefined, () => {});
    }

    for (const consumer of this.#consumers) {
      if (consumer.resolve) {
        if (reason !== undefined) {
          consumer.reject?.(reason);
        } else {
          consumer.resolve({ __proto__: null, done: true, value: undefined });
        }
        consumer.resolve = null;
        consumer.reject = null;
      }
      consumer.detached = true;
    }
    this.#consumers.clear();

    for (let i = 0; i < this.#pullWaiters.length; i++) {
      this.#pullWaiters[i]();
    }
    this.#pullWaiters = [];
  }

  [Symbol.dispose]() {
    this.cancel();
  }

  // Internal methods

  async #waitForBufferSpace() {
    while (this.#buffer.length >= this.#options.highWaterMark) {
      if (this.#cancelled || this.#sourceError || this.#sourceExhausted) {
        return !this.#cancelled;
      }

      switch (this.#options.backpressure) {
        case "strict":
          throw $ERR_OUT_OF_RANGE("buffer size", `<= ${this.#options.highWaterMark}`, this.#buffer.length);
        case "block": {
          const { promise, resolve } = Promise.withResolvers<void>();
          this.#pullWaiters.push(resolve);
          await promise;
          break;
        }
        case "drop-oldest":
          this.#buffer.shift();
          this.#bufferStart++;
          for (const consumer of this.#consumers) {
            if (consumer.cursor < this.#bufferStart) {
              this.#deleteConsumerFromMin(consumer);
              consumer.cursor = this.#bufferStart;
            }
          }
          this.#recomputeMinCursor();
          return true;
        case "drop-newest":
          return true;
      }
    }
    return true;
  }

  #pullFromSource() {
    if (this.#sourceExhausted || this.#cancelled) {
      return Promise.resolve();
    }

    if (this.#pulling) {
      const { promise, resolve } = Promise.withResolvers<void>();
      this.#pullWaiters.push(resolve);
      return promise;
    }

    this.#pulling = true;

    return (async () => {
      try {
        if (!this.#sourceIterator) {
          if (isAsyncIterable(this.#source)) {
            this.#sourceIterator = this.#source[Symbol.asyncIterator]();
          } else if (isSyncIterable(this.#source)) {
            const syncIterator = this.#source[Symbol.iterator]();
            this.#sourceIterator = {
              __proto__: null,
              async next() {
                return syncIterator.next();
              },
              async return() {
                return syncIterator.return?.() ?? { __proto__: null, done: true, value: undefined };
              },
            };
          } else {
            throw $ERR_INVALID_ARG_TYPE("source", ["AsyncIterable", "Iterable"], this.#source);
          }
        }

        const result = await (USES_THREADS
          ? require("internal/threads").here(this.#sourceIterator.next())
          : this.#sourceIterator.next());

        if (result.done) {
          if (USES_THREADS) {
            const abort = require("internal/threads").dueAbortOf(this);
            if (abort) await abort;
          }
          this.#sourceExhausted = true;
        } else {
          this.#buffer.push(result.value);
        }
      } catch (error) {
        this.#sourceError = wrapError(error);
        this.#sourceExhausted = true;
      } finally {
        this.#pulling = false;
        for (let i = 0; i < this.#pullWaiters.length; i++) {
          this.#pullWaiters[i]();
        }
        this.#pullWaiters = [];
      }
    })();
  }

  #tryTrimBuffer() {
    if (this.#cachedMinCursorConsumers === 0) {
      this.#recomputeMinCursor();
    }
    const trimCount = this.#cachedMinCursor - this.#bufferStart;
    if (trimCount > 0) {
      this.#buffer.trimFront(trimCount);
      this.#bufferStart = this.#cachedMinCursor;
      for (let i = 0; i < this.#pullWaiters.length; i++) {
        this.#pullWaiters[i]();
      }
      this.#pullWaiters = [];
    }
  }

  #recomputeMinCursor() {
    const { minCursor, minCursorConsumers } = getMinCursor(this.#consumers, this.#bufferStart + this.#buffer.length);
    this.#cachedMinCursor = minCursor;
    this.#cachedMinCursorConsumers = minCursorConsumers;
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
}

// =============================================================================
// Sync Share Implementation
// =============================================================================

class SyncShareImpl {
  #source: Iterable<unknown>;
  #options: ResolvedShareOptions;
  #buffer = new RingBuffer();
  #bufferStart = 0;
  #consumers = new Set<SyncShareConsumerState>();
  #sourceIterator: Iterator<unknown> | null = null;
  #sourceExhausted = false;
  #sourceError: unknown = null;
  #cancelled = false;
  #cachedMinCursor = 0;
  #cachedMinCursorConsumers = 0;

  constructor(source, options) {
    this.#source = source;
    this.#options = options;
  }

  get consumerCount() {
    return this.#consumers.size;
  }

  get bufferSize() {
    return this.#buffer.length;
  }

  pull(...transforms) {
    const rawConsumer = this.#createRawConsumer();

    if (transforms.length > 0) {
      return pullSyncWithTransforms(rawConsumer, ...transforms);
    }
    return rawConsumer;
  }

  #createRawConsumer() {
    const state: SyncShareConsumerState = {
      __proto__: null,
      cursor: this.#bufferStart,
      detached: false,
    };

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

    return {
      __proto__: null,
      [Symbol.iterator]() {
        return {
          __proto__: null,
          next() {
            if (state.detached) {
              return { __proto__: null, done: true, value: undefined };
            }
            if (self.#sourceError) {
              state.detached = true;
              self.#deleteConsumer(state);
              throw self.#sourceError;
            }
            if (self.#cancelled) {
              state.detached = true;
              self.#deleteConsumer(state);
              return { __proto__: null, done: true, value: undefined };
            }

            const bufferIndex = state.cursor - self.#bufferStart;
            if (bufferIndex < self.#buffer.length) {
              const chunk = self.#buffer.get(bufferIndex);
              const cursor = state.cursor;
              state.cursor++;
              if (cursor === self.#cachedMinCursor && --self.#cachedMinCursorConsumers === 0) {
                self.#tryTrimBuffer();
              }
              return { __proto__: null, done: false, value: chunk };
            }

            if (self.#sourceExhausted) {
              state.detached = true;
              self.#deleteConsumer(state);
              return { __proto__: null, done: true, value: undefined };
            }

            // Check buffer limit
            if (self.#buffer.length >= self.#options.highWaterMark) {
              switch (self.#options.backpressure) {
                case "strict":
                  throw $ERR_OUT_OF_RANGE("buffer size", `<= ${self.#options.highWaterMark}`, self.#buffer.length);
                case "block":
                  throw $ERR_OUT_OF_RANGE(
                    "buffer size",
                    `<= ${self.#options.highWaterMark} ` + "(blocking not available in sync context)",
                    self.#buffer.length,
                  );
                case "drop-oldest":
                  self.#buffer.shift();
                  self.#bufferStart++;
                  for (const consumer of self.#consumers) {
                    if (consumer.cursor < self.#bufferStart) {
                      self.#deleteConsumerFromMin(consumer);
                      consumer.cursor = self.#bufferStart;
                    }
                  }
                  self.#recomputeMinCursor();
                  break;
                case "drop-newest":
                  state.detached = true;
                  self.#deleteConsumer(state);
                  return { __proto__: null, done: true, value: undefined };
              }
            }

            self.#pullFromSource();

            if (self.#sourceError) {
              state.detached = true;
              self.#deleteConsumer(state);
              throw self.#sourceError;
            }

            const newBufferIndex = state.cursor - self.#bufferStart;
            if (newBufferIndex < self.#buffer.length) {
              const chunk = self.#buffer.get(newBufferIndex);
              const cursor = state.cursor;
              state.cursor++;
              if (cursor === self.#cachedMinCursor && --self.#cachedMinCursorConsumers === 0) {
                self.#tryTrimBuffer();
              }
              return { __proto__: null, done: false, value: chunk };
            }

            if (self.#sourceExhausted) {
              state.detached = true;
              self.#deleteConsumer(state);
              return { __proto__: null, done: true, value: undefined };
            }

            return { __proto__: null, done: true, value: undefined };
          },

          return() {
            state.detached = true;
            if (self.#deleteConsumer(state)) {
              self.#tryTrimBuffer();
            }
            return { __proto__: null, done: true, value: undefined };
          },

          throw() {
            state.detached = true;
            if (self.#deleteConsumer(state)) {
              self.#tryTrimBuffer();
            }
            return { __proto__: null, done: true, value: undefined };
          },
        };
      },
    };
  }

  cancel(reason?) {
    if (this.#cancelled) return;
    this.#cancelled = true;

    if (reason !== undefined) {
      this.#sourceError = reason;
    }

    if (this.#sourceIterator?.return) {
      this.#sourceIterator.return();
    }

    for (const consumer of this.#consumers) {
      consumer.detached = true;
    }
    this.#consumers.clear();
  }

  [Symbol.dispose]() {
    this.cancel();
  }

  #pullFromSource() {
    if (this.#sourceExhausted || this.#cancelled) return;

    try {
      this.#sourceIterator ||= this.#source[Symbol.iterator]();

      const result = this.#sourceIterator.next();

      if (result.done) {
        this.#sourceExhausted = true;
      } else {
        this.#buffer.push(result.value);
      }
    } catch (error) {
      this.#sourceError = wrapError(error);
      this.#sourceExhausted = true;
    }
  }

  #tryTrimBuffer() {
    if (this.#cachedMinCursorConsumers === 0) {
      this.#recomputeMinCursor();
    }
    const trimCount = this.#cachedMinCursor - this.#bufferStart;
    if (trimCount > 0) {
      this.#buffer.trimFront(trimCount);
      this.#bufferStart = this.#cachedMinCursor;
    }
  }

  #recomputeMinCursor() {
    const { minCursor, minCursorConsumers } = getMinCursor(this.#consumers, this.#bufferStart + this.#buffer.length);
    this.#cachedMinCursor = minCursor;
    this.#cachedMinCursorConsumers = minCursorConsumers;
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
}

function onShareCancel(shareImpl: ShareImpl, signal: AbortSignal) {
  onSignalAbort(signal, () => shareImpl.cancel(signal.reason));
}

// =============================================================================
// Public API
// =============================================================================

function share(source, options: ShareOptions = { __proto__: null }) {
  // Normalize source via from() - accepts strings, ArrayBuffers, protocols, etc.
  const normalized = from(source);
  validateObject(options, "options");
  const { highWaterMark = kMultiConsumerDefaultHWM, backpressure = "strict", signal } = options;
  validateInteger(highWaterMark, "options.highWaterMark");
  validateBackpressure(backpressure);
  if (signal !== undefined) {
    validateAbortSignal(signal, "options.signal");
  }

  const opts = {
    __proto__: null,
    highWaterMark: clampHWM(highWaterMark),
    backpressure,
    signal,
  };

  const shareImpl = new ShareImpl(normalized, opts);

  if (signal) {
    onShareCancel(shareImpl, signal);
    if (USES_THREADS) require("internal/threads").stopsWithSignal(shareImpl, signal);
  }

  return shareImpl;
}

function shareSync(source, options: ShareOptions = { __proto__: null }) {
  // Normalize source via fromSync() - accepts strings, ArrayBuffers, protocols, etc.
  const normalized = fromSync(source);
  validateObject(options, "options");
  const { highWaterMark = kMultiConsumerDefaultHWM, backpressure = "strict" } = options;
  validateInteger(highWaterMark, "options.highWaterMark");
  validateBackpressure(backpressure);

  const opts = {
    __proto__: null,
    highWaterMark: clampHWM(highWaterMark),
    backpressure,
  };

  return new SyncShareImpl(normalized, opts);
}

function isShareable(value): value is Record<symbol, (options?: unknown) => unknown> {
  return hasProtocol(value, shareProtocol);
}

function isSyncShareable(value): value is Record<symbol, (options?: unknown) => unknown> {
  return hasProtocol(value, shareSyncProtocol);
}

const Share = {
  __proto__: null,
  from(input, options) {
    if (isShareable(input)) {
      const result = input[shareProtocol](options);
      if (result === null || typeof result !== "object") {
        throw $ERR_INVALID_RETURN_VALUE("an object", "[Symbol.for('Stream.shareProtocol')]", result);
      }
      return result;
    }
    if (isAsyncIterable(input) || isSyncIterable(input)) {
      return share(input, options);
    }
    throw $ERR_INVALID_ARG_TYPE("input", ["Shareable", "AsyncIterable", "Iterable"], input);
  },
};

const SyncShare = {
  __proto__: null,
  fromSync(input, options) {
    if (isSyncShareable(input)) {
      const result = input[shareSyncProtocol](options);
      if (result === null || typeof result !== "object") {
        throw $ERR_INVALID_RETURN_VALUE("an object", "[Symbol.for('Stream.shareSyncProtocol')]", result);
      }
      return result;
    }
    if (isSyncIterable(input)) {
      return shareSync(input, options);
    }
    throw $ERR_INVALID_ARG_TYPE("input", ["SyncShareable", "Iterable"], input);
  },
};

export default {
  Share,
  SyncShare,
  share,
  shareSync,
};
