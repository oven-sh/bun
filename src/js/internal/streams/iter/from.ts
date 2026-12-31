"use strict";

// New Streams API - from() and fromSync()
//
// Creates normalized byte stream iterables from various input types.
// Handles recursive flattening of nested iterables and protocol conversions.

const { isAnyArrayBuffer, isPromise, isTypedArray, isUint8Array } = require("node:util/types");

const { getProtocolMethod, kValidatedSource, toStreamable, toAsyncStreamable } = require("internal/streams/iter/types");

interface Source {
  __proto__?: null;
  [Symbol.asyncIterator](): AsyncIterableIterator<Uint8Array[]>;
}
type SyncSource = Iterable<Uint8Array[]> & { __proto__?: null };

// Not the one of utils.ts: see batched.ts.
const encoder = new TextEncoder();

// Maximum number of chunks to yield per batch from from()/fromSync().
// Bounds peak memory when arrays flow through transforms, which must
// allocate output for the entire batch at once.
const FROM_BATCH_SIZE = 128;
const kNormalizationCancelled = Symbol("kNormalizationCancelled");
// Yielded by normalizeAsyncValue() (only when `emitFlush` is true) right
// before it waits on a promise or on a nested async iterable. Callers that
// batch chunks yield whatever they have collected so far, so that chunks that
// are already available are not held back until the wait completes.
const kFlushBatch = Symbol("kFlushBatch");

function createNormalizationContext() {
  return {
    __proto__: null,
    cancelled: false,
    reason: undefined,
    resolve: null,
    suppressCleanup: false,
  };
}

function cancelNormalization(context, reason, suppressCleanup = false) {
  if (context.cancelled) return;
  context.cancelled = true;
  context.reason = reason;
  context.suppressCleanup = suppressCleanup;
  context.resolve?.(kNormalizationCancelled);
}

function throwIfNormalizationCancelled(context) {
  if (context?.cancelled) throw context.reason;
}

async function waitForNormalization(value, context) {
  if (context === undefined) return value;
  const { promise, resolve } = Promise.withResolvers();
  if (context.cancelled) {
    resolve(kNormalizationCancelled);
  } else {
    context.resolve = resolve;
  }
  try {
    const result = await Promise.race([Promise.$resolve(value), promise]);
    throwIfNormalizationCancelled(context);
    return result;
  } finally {
    if (context.resolve === resolve) context.resolve = null;
  }
}

function createNormalizationIterator(createIterator) {
  const context = createNormalizationContext();
  const iterator = createIterator(context);
  return {
    __proto__: null,
    next(value) {
      return iterator.next.$call(iterator, value);
    },
    return(value) {
      cancelNormalization(context, new DOMException("Aborted", "AbortError"));
      return iterator.return.$call(iterator, value);
    },
    throw(error) {
      cancelNormalization(context, error, true);
      return iterator.throw.$call(iterator, error);
    },
    [Symbol.asyncIterator]() {
      return this;
    },
  };
}

function createNormalizationSource(createIterator) {
  return {
    __proto__: null,
    [Symbol.asyncIterator]() {
      return createNormalizationIterator(createIterator);
    },
  };
}

// =============================================================================
// Type Guards and Detection
// =============================================================================

/**
 * Check if value is a primitive chunk (string, ArrayBuffer, or ArrayBufferView).
 * @returns {boolean}
 */
function isPrimitiveChunk(value) {
  return typeof value === "string" || isAnyArrayBuffer(value) || ArrayBuffer.isView(value);
}

/**
 * Check if value is a sync iterable (has Symbol.iterator).
 * @returns {boolean}
 */
function isSyncIterable(value): value is Iterable<unknown> {
  // We do not consider regular strings to be sync iterables in this context.
  // We don't care about boxed strings (String objects) since they are uncommon.
  return typeof value !== "string" && typeof value?.[Symbol.iterator] === "function";
}

/**
 * Check if value is an async iterable (has Symbol.asyncIterator).
 * @returns {boolean}
 */
function isAsyncIterable(value): value is AsyncIterable<unknown> {
  return typeof value?.[Symbol.asyncIterator] === "function";
}

// =============================================================================
// Primitive Conversion
// =============================================================================

/**
 * Convert a primitive chunk to Uint8Array.
 * - string: UTF-8 encoded
 * - ArrayBuffer: wrapped as Uint8Array view (no copy)
 * - ArrayBufferView: converted to Uint8Array view of same memory
 * @param {string|ArrayBuffer|ArrayBufferView} chunk
 * @returns {Uint8Array}
 */
function primitiveToUint8Array(chunk) {
  if (typeof chunk === "string") {
    return encoder.encode(chunk);
  }
  if (isAnyArrayBuffer(chunk)) {
    return new Uint8Array(chunk);
  }
  if (isUint8Array(chunk)) {
    return chunk;
  }
  // Other ArrayBufferView types (Int8Array, DataView, etc.)
  return arrayBufferViewToUint8Array(chunk);
}

function arrayBufferViewToUint8Array(chunk) {
  if (isTypedArray(chunk)) {
    return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
  }
  return new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
}

// =============================================================================
// Sync Normalization (for fromSync and sync contexts)
// =============================================================================

/**
 * Normalize a sync streamable yield value to Uint8Array chunks.
 * Recursively flattens arrays, iterables, and protocol conversions.
 * @yields {Uint8Array}
 */
function* normalizeSyncValue(value): Generator<Uint8Array, void, unknown> {
  // Handle primitives
  if (isPrimitiveChunk(value)) {
    yield primitiveToUint8Array(value);
    return;
  }

  // Handle ToStreamable protocol
  const streamableMethod = getProtocolMethod(value, toStreamable);
  if (streamableMethod !== undefined) {
    const result = streamableMethod.$call(value);
    yield* normalizeSyncValue(result);
    return;
  }

  // Handle arrays (which are also iterable, but check first for efficiency)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      yield* normalizeSyncValue(value[i]);
    }
    return;
  }

  // Handle other sync iterables
  if (isSyncIterable(value)) {
    for (const item of value) {
      yield* normalizeSyncValue(item);
    }
    return;
  }

  // Reject: no valid conversion
  throw $ERR_INVALID_ARG_TYPE("value", ["string", "ArrayBuffer", "ArrayBufferView", "Iterable", "toStreamable"], value);
}

/**
 * Check if value is already a Uint8Array[] batch (fast path).
 * @returns {boolean}
 */
function isUint8ArrayBatch(value): value is Uint8Array[] {
  if (!Array.isArray(value)) return false;
  const len = value.length;
  if (len === 0) return true;
  // Fast path: single-element batch (most common from transforms)
  if (len === 1) return isUint8Array(value[0]);
  // Check first and last before iterating all elements
  if (!isUint8Array(value[0]) || !isUint8Array(value[len - 1])) return false;
  if (len === 2) return true;
  for (let i = 1; i < len - 1; i++) {
    if (!isUint8Array(value[i])) return false;
  }
  return true;
}

function* yieldBoundedBatch(batch: Uint8Array[]) {
  if (batch.length === 0) {
    return;
  }
  if (batch.length <= FROM_BATCH_SIZE) {
    yield batch;
    return;
  }
  for (let i = 0; i < batch.length; i += FROM_BATCH_SIZE) {
    yield batch.slice(i, i + FROM_BATCH_SIZE);
  }
}

/**
 * Normalize a sync streamable source, yielding batches of Uint8Array.
 * @param {Iterable} source
 * @yields {Uint8Array[]}
 */
function* normalizeSyncSource(source) {
  let batch: Uint8Array[] = [];

  for (const value of source) {
    // Fast path 1: value is already a Uint8Array[] batch
    if (isUint8ArrayBatch(value)) {
      if (batch.length > 0) {
        yield batch;
        batch = [];
      }
      yield* yieldBoundedBatch(value);
      continue;
    }
    // Fast path 2: value is a single Uint8Array (very common)
    if (isUint8Array(value)) {
      batch.push(value);
      if (batch.length === FROM_BATCH_SIZE) {
        yield batch;
        batch = [];
      }
      continue;
    }
    // Slow path: normalize the value
    if (batch.length > 0) {
      yield batch;
      batch = [];
    }
    let valueBatch: Uint8Array[] = [];
    for (const chunk of normalizeSyncValue(value)) {
      valueBatch.push(chunk);
      if (valueBatch.length === FROM_BATCH_SIZE) {
        yield valueBatch;
        valueBatch = [];
      }
    }
    if (valueBatch.length > 0) {
      yield valueBatch;
    }
  }

  if (batch.length > 0) {
    yield batch;
  }
}

function yieldNormalizationAbortable(source, context) {
  if (context === undefined) return source;
  return {
    __proto__: null,
    [Symbol.asyncIterator]() {
      const iteratorMethod = source[Symbol.asyncIterator];
      const iterator = iteratorMethod.$call(source);
      const nextMethod = iterator.next;
      let completed = false;
      let closed = false;
      let reading = false;

      async function closeSource(suppressError) {
        if (closed) return;
        closed = true;
        completed = true;

        if (suppressError) {
          try {
            const returnMethod = iterator.return;
            if (typeof returnMethod === "function") {
              const cleanup = Promise.$resolve().$then(() => returnMethod.$call(iterator));
              $pokePromiseAsHandled(cleanup);
            }
          } catch {
            // Cancellation has precedence over source cleanup errors.
          }
          return;
        }

        const returnMethod = iterator.return;
        if (typeof returnMethod === "function") {
          const result = await returnMethod.$call(iterator);
          if ((typeof result !== "object" && typeof result !== "function") || result === null) {
            throw $ERR_INVALID_RETURN_VALUE("an object", "iterator.return()", result);
          }
        }
      }

      return {
        __proto__: null,
        async next() {
          if (completed) {
            return { __proto__: null, done: true, value: undefined };
          }
          throwIfNormalizationCancelled(context);
          reading = true;

          try {
            const next = nextMethod.$call(iterator);
            const result = await waitForNormalization(next, context);
            if ((typeof result !== "object" && typeof result !== "function") || result === null) {
              throw $ERR_INVALID_RETURN_VALUE("an object", "iterator.next()", result);
            }
            if (result.done) {
              reading = false;
              throwIfNormalizationCancelled(context);
              completed = true;
              closed = true;
              return { __proto__: null, done: true, value: result.value };
            }
            const value = result.value;
            reading = false;
            throwIfNormalizationCancelled(context);
            return { __proto__: null, done: false, value };
          } catch (error) {
            if (context.cancelled) await closeSource(true);
            reading = false;
            throw error;
          }
        },
        async return(value) {
          await closeSource(context.suppressCleanup || (context.cancelled && reading));
          return { __proto__: null, done: true, value };
        },
        async throw(error) {
          await closeSource(context.suppressCleanup || (context.cancelled && reading));
          throw error;
        },
        [Symbol.asyncIterator]() {
          return this;
        },
      };
    },
  };
}

// =============================================================================
// Async Normalization (for from and async contexts)
// =============================================================================

/**
 * Normalize an async streamable yield value to Uint8Array chunks.
 * Recursively flattens arrays, iterables, async iterables, promises,
 * and protocol conversions.
 * @yields {Uint8Array}
 */
async function* normalizeAsyncValue(
  value,
  allowNestedAsyncStreamables = true,
  context?,
  emitFlush = false,
): AsyncGenerator<any, void, unknown> {
  throwIfNormalizationCancelled(context);

  // Handle promises first
  if (isPromise(value)) {
    if (emitFlush) yield kFlushBatch;
    const resolved = await waitForNormalization(value, context);
    yield* normalizeAsyncValue(resolved, allowNestedAsyncStreamables, context, emitFlush);
    return;
  }

  // Handle primitives
  if (isPrimitiveChunk(value)) {
    yield primitiveToUint8Array(value);
    return;
  }

  const hasDisallowedAsyncIterator = !allowNestedAsyncStreamables && isAsyncIterable(value);
  const asyncStreamableMethod = hasDisallowedAsyncIterator ? undefined : getProtocolMethod(value, toAsyncStreamable);
  if (hasDisallowedAsyncIterator || (!allowNestedAsyncStreamables && asyncStreamableMethod !== undefined)) {
    throw $ERR_INVALID_ARG_TYPE(
      "value",
      ["string", "ArrayBuffer", "ArrayBufferView", "Iterable", "toStreamable"],
      value,
    );
  }

  // Handle ToAsyncStreamable protocol (check before ToStreamable)
  if (asyncStreamableMethod !== undefined) {
    const result = asyncStreamableMethod.$call(value);
    if (isPromise(result)) {
      if (emitFlush) yield kFlushBatch;
      yield* normalizeAsyncValue(
        await waitForNormalization(result, context),
        allowNestedAsyncStreamables,
        context,
        emitFlush,
      );
    } else {
      yield* normalizeAsyncValue(result, allowNestedAsyncStreamables, context, emitFlush);
    }
    return;
  }

  // Handle ToStreamable protocol
  const streamableMethod = getProtocolMethod(value, toStreamable);
  if (streamableMethod !== undefined) {
    const result = streamableMethod.$call(value);
    yield* normalizeAsyncValue(result, allowNestedAsyncStreamables, context, emitFlush);
    return;
  }

  // Handle arrays (which are also iterable, but check first for efficiency)
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      yield* normalizeAsyncValue(value[i], allowNestedAsyncStreamables, context, emitFlush);
    }
    return;
  }

  // Handle async iterables (check before sync iterables since some objects
  // have both)
  if (isAsyncIterable(value)) {
    const iterable = yieldNormalizationAbortable(value, context);
    if (emitFlush) yield kFlushBatch;
    for await (const item of iterable) {
      yield* normalizeAsyncValue(item, allowNestedAsyncStreamables, context, emitFlush);
      if (emitFlush) yield kFlushBatch;
    }
    return;
  }

  // Handle sync iterables
  if (isSyncIterable(value)) {
    for (const item of value) {
      yield* normalizeAsyncValue(item, allowNestedAsyncStreamables, context, emitFlush);
    }
    return;
  }

  // Reject: no valid conversion
  throw $ERR_INVALID_ARG_TYPE(
    "value",
    ["string", "ArrayBuffer", "ArrayBufferView", "Iterable", "AsyncIterable", "toStreamable", "toAsyncStreamable"],
    value,
  );
}

/**
 * Normalize an async streamable source, yielding batches of Uint8Array.
 * @param {AsyncIterable|Iterable} source
 * @yields {Uint8Array[]}
 */
async function* normalizeAsyncSource(source, context) {
  throwIfNormalizationCancelled(context);

  // Prefer async iteration if available
  if (isAsyncIterable(source)) {
    const iterable = yieldNormalizationAbortable(source, context);
    for await (const value of iterable) {
      // Fast path 1: value is already a Uint8Array[] batch
      if (isUint8ArrayBatch(value)) {
        yield* yieldBoundedBatch(value);
        continue;
      }
      // Fast path 2: value is a single Uint8Array (very common)
      if (isUint8Array(value)) {
        yield [value];
        continue;
      }
      // Slow path: normalize the value. Chunks are batched, but whatever has
      // been collected is yielded before waiting on async content (such as a
      // nested async iterable), so data is not held back until it ends.
      let batch: Uint8Array[] = [];
      for await (const chunk of normalizeAsyncValue(value, true, context, true)) {
        if (chunk === kFlushBatch) {
          if (batch.length > 0) {
            yield batch;
            batch = [];
          }
          continue;
        }
        batch.push(chunk);
        if (batch.length === FROM_BATCH_SIZE) {
          yield batch;
          batch = [];
        }
      }
      if (batch.length > 0) {
        yield batch;
      }
    }
    return;
  }

  // Fall back to sync iteration - batch sync values together with a bound.
  if (isSyncIterable(source)) {
    let batch: Uint8Array[] = [];

    for (const value of source) {
      throwIfNormalizationCancelled(context);
      // Fast path 1: value is already a Uint8Array[] batch
      if (isUint8ArrayBatch(value)) {
        // Flush any accumulated batch first
        if (batch.length > 0) {
          yield batch;
          batch = [];
        }
        yield* yieldBoundedBatch(value);
        continue;
      }
      // Fast path 2: value is a single Uint8Array (very common)
      if (isUint8Array(value)) {
        batch.push(value);
        if (batch.length === FROM_BATCH_SIZE) {
          yield batch;
          batch = [];
        }
        continue;
      }
      // Slow path: normalize the value - must flush and yield individually
      if (batch.length > 0) {
        yield batch;
        batch = [];
      }
      let asyncBatch: Uint8Array[] = [];
      for await (const chunk of normalizeAsyncValue(value, false, context, true)) {
        if (chunk === kFlushBatch) {
          if (asyncBatch.length > 0) {
            yield asyncBatch;
            asyncBatch = [];
          }
          continue;
        }
        asyncBatch.push(chunk);
        if (asyncBatch.length === FROM_BATCH_SIZE) {
          yield asyncBatch;
          asyncBatch = [];
        }
      }
      if (asyncBatch.length > 0) {
        yield asyncBatch;
      }
    }

    // Yield any remaining batched values
    if (batch.length > 0) {
      yield batch;
    }
    return;
  }

  throw $ERR_INVALID_ARG_TYPE("source", ["Iterable", "AsyncIterable"], source);
}

async function* normalizeAsyncStreamableResult(result, context) {
  const resolved = await waitForNormalization(result, context);
  const source = resolved?.[kValidatedSource] ? resolved : from(resolved);
  yield* yieldNormalizationAbortable(source, context);
}

// =============================================================================
// Public API: from() and fromSync()
// =============================================================================

/**
 * Create a SyncByteStreamReadable from a ByteInput or SyncStreamable.
 * @param {string|ArrayBuffer|ArrayBufferView|Iterable} input
 * @returns {Iterable<Uint8Array[]>}
 */
function fromSync(input): SyncSource {
  if (input == null) {
    throw $ERR_INVALID_ARG_TYPE("input", ["a non-null value"], input);
  }

  // Check for primitives first (ByteInput)
  if (isPrimitiveChunk(input)) {
    const chunk = primitiveToUint8Array(input);
    return {
      __proto__: null,
      *[Symbol.iterator]() {
        yield [chunk];
      },
    };
  }

  // Check toStreamable protocol (takes precedence over iteration protocols).
  // toAsyncStreamable is ignored entirely in fromSync.
  const streamableMethod = getProtocolMethod(input, toStreamable);
  if (streamableMethod !== undefined) {
    return fromSync(streamableMethod.$call(input));
  }

  // Fast path: Uint8Array[] - yield in bounded sub-batches.
  // Yielding the entire array as one batch forces downstream transforms
  // to process all data at once, causing peak memory proportional to total
  // data volume. Sub-batching keeps peak memory bounded while preserving
  // the throughput benefit of batched processing.
  if (Array.isArray(input)) {
    if (input.length === 0) {
      return {
        __proto__: null,
        *[Symbol.iterator]() {
          // Empty - yield nothing
        },
      };
    }
    // Check if it's an array of Uint8Array (common case)
    if (isUint8Array(input[0])) {
      const allUint8 = input.every(isUint8Array);
      if (allUint8) {
        const batch = input;
        return {
          __proto__: null,
          *[Symbol.iterator]() {
            if (batch.length <= FROM_BATCH_SIZE) {
              yield batch;
            } else {
              for (let i = 0; i < batch.length; i += FROM_BATCH_SIZE) {
                yield batch.slice(i, i + FROM_BATCH_SIZE);
              }
            }
          },
        };
      }
    }
  }

  const isIterable = isSyncIterable(input);

  // Reject explicit async-only inputs
  if (!isIterable && isAsyncIterable(input)) {
    throw $ERR_INVALID_ARG_TYPE("input", ["a synchronous input, not an async iterable"], input);
  }
  if (!isIterable && typeof input === "object" && input !== null && typeof input.then === "function") {
    throw $ERR_INVALID_ARG_TYPE("input", ["a synchronous input, not a promise"], input);
  }

  // Must be a SyncStreamable
  if (!isIterable) {
    throw $ERR_INVALID_ARG_TYPE(
      "input",
      ["string", "ArrayBuffer", "ArrayBufferView", "Iterable", "toStreamable"],
      input,
    );
  }

  return {
    __proto__: null,
    *[Symbol.iterator]() {
      yield* normalizeSyncSource(input);
    },
  };
}

/**
 * Create a ByteStreamReadable from a ByteInput or Streamable.
 * @param {string|ArrayBuffer|ArrayBufferView|Iterable|AsyncIterable} input
 * @returns {AsyncIterable<Uint8Array[]>}
 */
function from(input): Source {
  if (input == null) {
    throw $ERR_INVALID_ARG_TYPE("input", ["a non-null value"], input);
  }

  // Check for primitives first (ByteInput)
  if (isPrimitiveChunk(input)) {
    const chunk = primitiveToUint8Array(input);
    return {
      __proto__: null,
      async *[Symbol.asyncIterator]() {
        yield [chunk];
      },
    };
  }

  // Check toAsyncStreamable protocol (takes precedence over toStreamable and
  // iteration protocols)
  const asyncStreamableMethod = getProtocolMethod(input, toAsyncStreamable);
  if (asyncStreamableMethod !== undefined) {
    let result = asyncStreamableMethod.$call(input);
    if (isPromise(result)) {
      result = result.$then(undefined, undefined);
      $pokePromiseAsHandled(result);
    }
    // Synchronous validated source (e.g. Readable batched iterator)
    if (result?.[kValidatedSource]) {
      return result;
    }
    return createNormalizationSource(context => normalizeAsyncStreamableResult(result, context));
  }

  // Check toStreamable protocol (takes precedence over iteration protocols)
  const streamableMethod = getProtocolMethod(input, toStreamable);
  if (streamableMethod !== undefined) {
    return from(streamableMethod.$call(input));
  }

  // Fast path: validated source already yields valid Uint8Array[] batches
  if (input[kValidatedSource]) {
    return input;
  }

  // Fast path: Uint8Array[] - yield in bounded sub-batches.
  // Yielding the entire array as one batch forces downstream transforms
  // to process all data at once, causing peak memory proportional to total
  // data volume. Sub-batching keeps peak memory bounded while preserving
  // the throughput benefit of batched processing.
  if (Array.isArray(input)) {
    if (input.length === 0) {
      return {
        __proto__: null,
        async *[Symbol.asyncIterator]() {
          // Empty - yield nothing
        },
      };
    }
    if (isUint8Array(input[0])) {
      const allUint8 = input.every(isUint8Array);
      if (allUint8) {
        const batch = input;
        return {
          __proto__: null,
          async *[Symbol.asyncIterator]() {
            if (batch.length <= FROM_BATCH_SIZE) {
              yield batch;
            } else {
              for (let i = 0; i < batch.length; i += FROM_BATCH_SIZE) {
                yield batch.slice(i, i + FROM_BATCH_SIZE);
              }
            }
          },
        };
      }
    }
  }

  // Must be a Streamable (sync or async iterable)
  if (!isSyncIterable(input) && !isAsyncIterable(input)) {
    throw $ERR_INVALID_ARG_TYPE(
      "input",
      ["string", "ArrayBuffer", "ArrayBufferView", "Iterable", "AsyncIterable", "toStreamable", "toAsyncStreamable"],
      input,
    );
  }

  return createNormalizationIterator(context => normalizeAsyncSource(input, context));
}

// =============================================================================
// Exports
// =============================================================================

export default {
  arrayBufferViewToUint8Array,
  from,
  fromSync,
  isAsyncIterable,
  isSyncIterable,
  isUint8ArrayBatch,
  normalizeAsyncValue,
};
