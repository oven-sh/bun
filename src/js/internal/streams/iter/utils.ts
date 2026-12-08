"use strict";

const { isSharedArrayBuffer, isUint8Array } = require("node:util/types");

const { validateInteger, validateOneOf } = require("internal/validators");
const { kValidatedTransform } = require("internal/streams/iter/types");

const {
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteLength,
  TypedArrayPrototypeGetByteOffset,
  uncurryThis,
} = require("internal/primordials");

type BatchEntry = import("internal/streams/iter/types").BatchEntry;
type ByteViewSnapshot = import("internal/streams/iter/types").ByteViewSnapshot;

const getArrayBufferGetter = (key: string) =>
  uncurryThis(Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, key)!.get);
const ArrayBufferPrototypeGetByteLength = getArrayBufferGetter("byteLength");
const ArrayBufferPrototypeGetDetached = getArrayBufferGetter("detached");
const ArrayBufferPrototypeGetResizable = getArrayBufferGetter("resizable");
const ObjectGetPrototypeOf = Object.getPrototypeOf;
const BufferPrototype = Buffer.prototype;
// A smaller Buffer is taken for one that Node would have cut out of its pool.
const kBufferPoolBypassThreshold = 4096;

const abortSignal: (signal: AbortSignal, reason: unknown) => void = $newCppFunction(
  "JSAbortSignal.cpp",
  "jsFunctionAbortSignalWithReason",
  2,
);

// Cached resolved promise to avoid allocating a new one on every sync fast-path.
const kResolvedPromise = Promise.$resolve();

// Shared TextEncoder instance for string conversion.
const encoder = new TextEncoder();

// Default high water marks for push and multi-consumer streams. These values
// are somewhat arbitrary but have been tested across various workloads and
// appear to yield the best overall throughput/latency balance.

/** Minimum and default byte budget for push streams (single-consumer). */
const kPushDefaultBudget = 16384;

/** Default byte budget for broadcast and share streams (multi-consumer). */
const kMultiConsumerDefaultBudget = 65536;

/**
 * Register a handler for an AbortSignal, handling the already-aborted case.
 * If the signal is already aborted, calls handler immediately.
 * Otherwise, adds a one-time 'abort' listener.
 * @param {AbortSignal} signal
 * @param {Function} handler
 */
function onSignalAbort(signal: AbortSignal, handler: () => void) {
  if (signal.aborted) {
    handler();
  } else {
    signal.addEventListener("abort", handler, { __proto__: null, once: true });
  }
}

function raceWithSignal(promise, signal) {
  if (signal === undefined) return promise;
  if (signal.aborted) return Promise.$reject(signal.reason);

  const { promise: signaledPromise, resolve, reject } = Promise.withResolvers();
  const onAbort = () => reject(signal.reason);
  signal.addEventListener("abort", onAbort, { __proto__: null, once: true });
  promise.$then(
    value => {
      signal.removeEventListener("abort", onAbort);
      resolve(value);
    },
    reason => {
      signal.removeEventListener("abort", onAbort);
      reject(reason);
    },
  );
  return signaledPromise;
}

function getOnAbort(reject, signal) {
  return () => reject(signal.reason);
}

/**
 * Read one item from an async iterator, rejecting early if the signal aborts.
 * @param {AsyncIterator} iterator - The iterator to read from.
 * @param {AbortSignal|undefined} signal - Optional abort signal.
 * @returns {Promise<IteratorResult<Uint8Array[]>>|IteratorResult<Uint8Array[]>}
 */
function abortableNext(iterator, signal) {
  if (signal === undefined) {
    return iterator.next();
  }

  signal.throwIfAborted();

  const next = iterator.next();
  const { promise, reject } = Promise.withResolvers();
  const onAbort = getOnAbort(reject, signal);
  signal.addEventListener("abort", onAbort, { __proto__: null, once: true });
  if (signal.aborted) {
    onAbort();
  }

  return Promise.race([next, promise]).finally(() => {
    signal.removeEventListener("abort", onAbort);
  });
}

/**
 * Wrap an async source so each pending read is abort-aware.
 * @param {AsyncIterable<Uint8Array[]>} source - The source to read from.
 * @param {AbortSignal|undefined} signal - Optional abort signal.
 * @returns {AsyncIterable<Uint8Array[]>}
 */
function yieldAbortable(source, signal) {
  if (signal === undefined) {
    return source;
  }

  return {
    __proto__: null,
    async *[Symbol.asyncIterator]() {
      const iterator = source[Symbol.asyncIterator]();
      let completed = false;
      let aborted = false;

      try {
        while (true) {
          const { done, value } = await abortableNext(iterator, signal);
          if (done) {
            completed = true;
            return;
          }
          signal.throwIfAborted();
          yield value;
        }
      } catch (error) {
        aborted = signal.aborted;
        throw error;
      } finally {
        if (!completed && typeof iterator.return === "function") {
          const result = iterator.return();
          if (aborted) {
            // Promise.$resolve(result) can reject if result is a thenable that
            // rejects, so mark it as handled even though the abort takes
            // precedence over the result of iterator.return().
            $pokePromiseAsHandled(Promise.$resolve(result));
          } else {
            await result;
          }
        }
      }
    },
  };
}

/**
 * Compute the minimum cursor across a set of consumers and count how many
 * consumers are at that cursor.
 * @param {Set} consumers - Set of objects with a `cursor` property
 * @param {number} fallback - Cursor to return when set is empty
 * @returns {{ minCursor: number, minCursorConsumers: number }}
 */
function getMinCursor(consumers, fallback) {
  let minCursor = fallback;
  let minCursorConsumers = 0;
  for (const consumer of consumers) {
    const cursor = consumer.cursor;
    if (cursor < minCursor) {
      minCursor = cursor;
      minCursorConsumers = 1;
    } else if (cursor === minCursor) {
      minCursorConsumers++;
    }
  }
  return { __proto__: null, minCursor, minCursorConsumers };
}

/**
 * Convert a chunk (string or Uint8Array) to Uint8Array.
 * Strings are UTF-8 encoded.
 * @param {Uint8Array|string} chunk
 * @returns {Uint8Array}
 */
function toUint8Array(chunk) {
  if (typeof chunk === "string") {
    return encoder.encode(chunk);
  }
  if (!isUint8Array(chunk)) {
    throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "Uint8Array"], chunk);
  }
  return chunk;
}

function snapshotByteView(value: Uint8Array): ByteViewSnapshot {
  const buffer = TypedArrayPrototypeGetBuffer(value);
  const sharedBufferView = isSharedArrayBuffer(buffer) ? new Uint8Array(buffer) : undefined;
  return {
    __proto__: null,
    value,
    buffer,
    bufferByteLength:
      sharedBufferView === undefined
        ? ArrayBufferPrototypeGetByteLength(buffer)
        : TypedArrayPrototypeGetByteLength(sharedBufferView),
    byteLength: TypedArrayPrototypeGetByteLength(value),
    byteOffset: TypedArrayPrototypeGetByteOffset(value),
    detached: sharedBufferView === undefined && ArrayBufferPrototypeGetDetached(buffer),
    sharedBufferView,
  };
}

function validateByteView(snapshot: ByteViewSnapshot) {
  const { value, buffer, bufferByteLength, byteLength, byteOffset, detached, sharedBufferView } = snapshot;
  const currentBufferByteLength =
    sharedBufferView === undefined
      ? ArrayBufferPrototypeGetByteLength(buffer)
      : TypedArrayPrototypeGetByteLength(sharedBufferView);
  const currentDetached = sharedBufferView === undefined && ArrayBufferPrototypeGetDetached(buffer);

  if (
    TypedArrayPrototypeGetBuffer(value) !== buffer ||
    currentBufferByteLength !== bufferByteLength ||
    TypedArrayPrototypeGetByteLength(value) !== byteLength ||
    TypedArrayPrototypeGetByteOffset(value) !== byteOffset ||
    currentDetached !== detached
  ) {
    throw $ERR_INVALID_STATE_TypeError("Byte view was resized or detached after being accepted");
  }
  return value;
}

/**
 * Validate an explicit `budget` option. The spec only requires the default
 * budget to be at least 16384 bytes; any positive explicit budget is valid.
 * @param {unknown} budget
 */
function validateBudget(budget) {
  validateInteger(budget, "options.budget", 1);
}

/**
 * Append a chunk to `chunks` for later concatenation, and the information
 * needed to detect that it was resized or detached in the meantime to
 * `checks`. This provides the same guarantee as snapshotByteView() and
 * validateByteView() without allocating a snapshot for every chunk in the
 * common case: a non-empty view of a fixed-length, non-shared ArrayBuffer can
 * only change by the buffer being detached, which makes its byteLength 0, so
 * its byteLength is all that needs to be recorded.
 * @param {Uint8Array[]} chunks
 * @param {Array<number|object>} checks
 * @param {Uint8Array} value
 * @returns {number} The byteLength of `value`.
 */
function recordChunk(chunks, checks, value) {
  const buffer = TypedArrayPrototypeGetBuffer(value);
  const byteLength = TypedArrayPrototypeGetByteLength(value);
  chunks.push(value);
  if (byteLength === 0 || isSharedArrayBuffer(buffer) || ArrayBufferPrototypeGetResizable(buffer)) {
    checks.push(snapshotByteView(value));
  } else {
    checks.push(byteLength);
  }
  return byteLength;
}

/**
 * Validate chunks recorded with recordChunk().
 * @param {Uint8Array[]} chunks
 * @param {Array<number|object>} checks
 * @returns {Uint8Array[]} `chunks`
 */
function validateRecordedChunks(chunks, checks) {
  for (let i = 0; i < chunks.length; i++) {
    const check = checks[i];
    if (typeof check !== "number") {
      validateByteView(check);
    } else if (TypedArrayPrototypeGetByteLength(chunks[i]) !== check) {
      throw $ERR_INVALID_STATE_TypeError("Byte view was resized or detached after being accepted");
    }
  }
  return chunks;
}

function createBatchEntry(chunks: Uint8Array[]): BatchEntry {
  const views = new Array(chunks.length);
  let byteLength = 0;
  for (let i = 0; i < chunks.length; i++) {
    const view = snapshotByteView(chunks[i]);
    views[i] = view;
    byteLength += view.byteLength;
  }
  return { __proto__: null, views, byteLength };
}

/**
 * Split a batch entry into consecutive entries that are each smaller than
 * `limit` bytes, preserving chunk order. A single chunk of `limit` bytes or
 * more forms an entry on its own. Returns `undefined` if no split is needed.
 * @param {{ views: object[], byteLength: number }} entry
 * @param {number} limit
 * @returns {Array<{ views: object[], byteLength: number }>|undefined}
 */
function splitBatchEntry(entry: BatchEntry, limit: number) {
  const { views } = entry;
  if (entry.byteLength < limit || views.length < 2) return undefined;
  const entries: BatchEntry[] = [];
  let current: ByteViewSnapshot[] = [];
  let byteLength = 0;
  for (let i = 0; i < views.length; i++) {
    const view = views[i];
    if (current.length > 0 && byteLength + view.byteLength >= limit) {
      entries.push({ __proto__: null, views: current, byteLength });
      current = [];
      byteLength = 0;
    }
    current.push(view);
    byteLength += view.byteLength;
  }
  entries.push({ __proto__: null, views: current, byteLength });
  return entries;
}

function validateBatchEntry(entry: BatchEntry): Uint8Array[] {
  const chunks = new Array(entry.views.length);
  for (let i = 0; i < entry.views.length; i++) {
    chunks[i] = validateByteView(entry.views[i]);
  }
  return chunks;
}

function copyBytes(chunk) {
  const copy = new Uint8Array(chunk.byteLength);
  copy.set(chunk);
  return copy;
}

/**
 * Concatenate multiple Uint8Arrays into a single Uint8Array.
 * @param {Uint8Array[]} chunks
 * @returns {Uint8Array}
 */
function concatBytes(chunks) {
  // Empty stream: return zero-length Uint8Array
  if (chunks.length === 0) {
    return new Uint8Array(0);
  }
  // Single chunk: return directly if it covers the entire backing buffer,
  // otherwise return a copy
  if (chunks.length === 1) {
    const chunk = chunks[0];
    // Bun's Buffer.from has no shared pool, so emulate Node's split: Buffers below the pool
    // threshold always copy; anything else covering its backing buffer is returned by identity.
    if (chunk.byteOffset === 0) {
      const buf = chunk.buffer;
      const isSmallBuffer =
        chunk.byteLength < kBufferPoolBypassThreshold && ObjectGetPrototypeOf(chunk) === BufferPrototype;
      if (!isSmallBuffer && !isSharedArrayBuffer(buf) && chunk.byteLength === buf.byteLength) {
        return chunk;
      }
    }
    return copyBytes(chunk);
  }
  // Multiple chunks: concatenate
  let totalByteLength = 0;
  for (let i = 0; i < chunks.length; i++) {
    totalByteLength += chunks[i].byteLength;
  }
  const concatenated = new Uint8Array(totalByteLength);
  let offset = 0;
  for (let i = 0; i < chunks.length; i++) {
    concatenated.set(chunks[i], offset);
    offset += chunks[i].byteLength;
  }
  return concatenated;
}

/**
 * Convert an array of chunks (strings or Uint8Arrays) to a Uint8Array[].
 * Always returns a fresh copy of the array.
 * @param {Array<Uint8Array|string>} chunks
 * @returns {Uint8Array[]}
 */
function convertChunks(chunks): Uint8Array[] {
  chunks = require("internal/streams/iter/webidl").converters.WriterChunkSequence(chunks);
  const len = chunks.length;
  const result = new Array(len);
  for (let i = 0; i < len; i++) {
    result[i] = toUint8Array(chunks[i]);
  }
  return result;
}

/**
 * Validate Writer options and return options.signal.
 * @param {object|undefined} options
 * @returns {AbortSignal|undefined}
 */
function getWriterSignal(options) {
  return require("internal/streams/iter/webidl").converters.WriteOptions(options).signal;
}

function toWriterUint8Array(chunk) {
  return toUint8Array(require("internal/streams/iter/webidl").converters.WriterChunk(chunk));
}

/**
 * Check if a value implements a Symbol-keyed protocol (has a function
 * at the given symbol key).
 * @param {unknown} value
 * @param {symbol} symbol
 * @returns {boolean}
 */
function getProtocolMethod(value, symbol) {
  // Functions are objects too, and may implement the protocols.
  if (value === null || (typeof value !== "object" && typeof value !== "function") || !(symbol in value)) {
    return undefined;
  }
  const method = value[symbol];
  return typeof method === "function" ? method : undefined;
}

const transformRecords = new WeakSet();

/**
 * Read and retain a stateful transform's callable exactly once.
 * @param {unknown} value
 * @returns {Function|object|undefined}
 */
function snapshotTransform(value) {
  if (typeof value === "function") return value;
  if (transformRecords.has(value)) return value;

  const transform = value?.transform;
  if (typeof transform !== "function") return undefined;

  const record = {
    __proto__: null,
    transform,
    receiver: value,
    [kValidatedTransform]: value[kValidatedTransform],
  };
  transformRecords.add(record);
  return record;
}

/**
 * Check if a value is a stateful transform object (has a transform method).
 * @param {unknown} value
 * @returns {boolean}
 */
function isTransformObject(value) {
  return transformRecords.has(value) || typeof value?.transform === "function";
}

/**
 * Parse variadic arguments for pull/pullSync.
 * Returns { transforms, options }
 * @param {Array} args
 * @returns {{ transforms: Array, options: unknown }}
 */
function parsePullArgs(args: unknown[]) {
  if (args.length === 0) {
    return { __proto__: null, transforms: [], options: undefined };
  }

  let transforms;
  let options;
  const last = args[args.length - 1];
  const lastTransform = snapshotTransform(last);
  if (lastTransform === undefined) {
    transforms = args.slice(0, -1);
    options = last;
  } else {
    transforms = args.slice();
    transforms[transforms.length - 1] = lastTransform;
    options = undefined;
  }

  for (let i = 0; i < transforms.length; i++) {
    const transform = snapshotTransform(transforms[i]);
    if (transform === undefined) {
      throw $ERR_INVALID_ARG_TYPE(`transforms[${i}]`, ["Function", "Object with transform()"], transforms[i]);
    }
    transforms[i] = transform;
  }

  return { __proto__: null, transforms, options };
}

/**
 * Validate backpressure option value.
 * @param {string} value
 */
function validateBackpressure(value) {
  validateOneOf(value, "options.backpressure", ["strict", "unbounded", "drop-oldest", "drop-newest"]);
}

export default {
  abortSignal,
  kMultiConsumerDefaultBudget,
  kPushDefaultBudget,
  kResolvedPromise,
  concatBytes,
  convertChunks,
  createBatchEntry,
  recordChunk,
  splitBatchEntry,
  getProtocolMethod,
  getWriterSignal,
  getMinCursor,
  isTransformObject,
  onSignalAbort,
  parsePullArgs,
  raceWithSignal,
  snapshotTransform,
  toUint8Array,
  toWriterUint8Array,
  validateBackpressure,
  validateBatchEntry,
  validateBudget,
  validateRecordedChunks,
  validateByteView,
  yieldAbortable,
};
