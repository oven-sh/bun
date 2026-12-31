"use strict";

// Compression / Decompression Transforms
//
// Creates bare native zlib handles (NativeZlib / NativeBrotli / NativeZstd),
// bypassing the stream.Transform / ZlibBase / EventEmitter machinery entirely.
// Compression runs on the threadpool via handle.write() (async) so
// I/O and upstream transforms can overlap with compression work.
// Each factory returns a transform descriptor that can be passed to pull().

const { Buffer } = require("node:buffer");
const { isArrayBufferView, isAnyArrayBuffer } = require("node:util/types");
const { kValidatedTransform } = require("internal/streams/iter/types");
const {
  checkRangesOrGetDefault,
  clampZlibChunkSize,
  kValidateObjectAllowArray,
  validateFiniteNumber,
  validateObject,
} = require("internal/validators");

const NativeZlib: $Bindgen.CompressionStreamConstructor<$Bindgen.NativeZlib> = $bindgen(
  "node_zlib_binding.bind.ts",
  "NativeZlib",
);
const NativeBrotli: $Bindgen.CompressionStreamConstructor<$Bindgen.NativeBrotli> = $bindgen(
  "node_zlib_binding.bind.ts",
  "NativeBrotli",
);
const NativeZstd: $Bindgen.CompressionStreamConstructor<$Bindgen.NativeZstd> = $bindgen(
  "node_zlib_binding.bind.ts",
  "NativeZstd",
);
const constants: Record<string, number> = process.binding("constants").zlib;

type OnError = (message: string, errno: number, code: string) => void;

/** A native handle, and the input it holds on to while the thread pool reads it. */
type Handle = $Bindgen.CompressionStream & { buffer?: ArrayBufferView | null };

interface CreatedHandle {
  __proto__?: null;
  handle: Handle;
  writeState: Uint32Array;
  chunkSize: number;
}

type CreateHandle = (processCallback: () => void, onError: OnError) => CreatedHandle;
type Batch = Uint8Array[] | null;

const Uint8ArraySlice = Uint8Array.prototype.slice;

// Matches node's internal/errors genericNodeError().
function genericNodeError(message, options) {
  const error: NodeJS.ErrnoException = new Error(message);
  error.errno = options.errno;
  error.code = options.code;
  return error;
}

const {
  // Zlib modes
  DEFLATE,
  INFLATE,
  GZIP,
  GUNZIP,
  BROTLI_ENCODE,
  BROTLI_DECODE,
  ZSTD_COMPRESS,
  ZSTD_DECOMPRESS,
  // Zlib flush
  Z_NO_FLUSH,
  Z_FINISH,
  // Zlib defaults
  Z_DEFAULT_WINDOWBITS,
  Z_DEFAULT_STRATEGY,
  // Brotli flush
  BROTLI_OPERATION_PROCESS,
  BROTLI_OPERATION_FINISH,
  // Zlib ranges
  Z_MIN_CHUNK,
  Z_MIN_WINDOWBITS,
  Z_MAX_WINDOWBITS,
  Z_MIN_LEVEL,
  Z_MAX_LEVEL,
  Z_MIN_MEMLEVEL,
  Z_MAX_MEMLEVEL,
  Z_FIXED,
  // Zstd flush
  ZSTD_e_continue,
  ZSTD_e_end,
} = constants;

// ---------------------------------------------------------------------------
// Option validation helpers (matching lib/zlib.js validation patterns)
// ---------------------------------------------------------------------------

// Default output buffer size for compression transforms. Larger than
// Z_DEFAULT_CHUNK (16KB) to reduce the number of threadpool re-entries
// when the engine has more output than fits in one buffer. 64KB matches
// BATCH_HWM and the typical input chunk size from pull().
const DEFAULT_OUTPUT_SIZE = 64 * 1024;

// Batch high water mark - yield output in chunks of approximately this size.
const BATCH_HWM = DEFAULT_OUTPUT_SIZE;

// Pre-allocated empty buffer for flush/finalize calls.
const kEmpty = Buffer.alloc(0);

function validateChunkSize(options) {
  let chunkSize = options.chunkSize;
  if (!validateFiniteNumber(chunkSize, "options.chunkSize")) {
    chunkSize = DEFAULT_OUTPUT_SIZE;
  } else if (chunkSize < Z_MIN_CHUNK) {
    throw $ERR_OUT_OF_RANGE("options.chunkSize", `>= ${Z_MIN_CHUNK}`, chunkSize);
  }
  return clampZlibChunkSize(chunkSize);
}

function validateDictionary(dictionary) {
  if (dictionary === undefined) return undefined;
  if (isArrayBufferView(dictionary)) return dictionary;
  if (isAnyArrayBuffer(dictionary)) return Buffer.from(dictionary);
  throw $ERR_INVALID_ARG_TYPE("options.dictionary", ["Buffer", "TypedArray", "DataView", "ArrayBuffer"], dictionary);
}

function validateParams(params, maxParam: number, makeError: (key) => Error) {
  if (params === undefined) return;
  validateObject(params, "options.params", kValidateObjectAllowArray);
  const keys = Object.keys(params);
  for (let i = 0; i < keys.length; i++) {
    const origKey = keys[i];
    const key = +origKey;
    if (Number.isNaN(key) || key < 0 || key > maxParam) {
      throw makeError(origKey);
    }
    const value = params[origKey];
    if (typeof value !== "number" && typeof value !== "boolean") {
      throw $ERR_INVALID_ARG_TYPE("options.params[key]", "number", value);
    }
  }
}

// ---------------------------------------------------------------------------
// Brotli / Zstd parameter arrays (computed once, reused per init call).
// Mirrors the pattern in lib/zlib.js.
// ---------------------------------------------------------------------------
const kMaxBrotliParam = Math.max(
  ...Object.entries(constants).map(({ 0: key, 1: value }) => (key.startsWith("BROTLI_PARAM_") ? value : 0)),
);
const brotliInitParamsArray = new Uint32Array(kMaxBrotliParam + 1);

const kMaxZstdCParam = Math.max(...Object.keys(constants).map(key => (key.startsWith("ZSTD_c_") ? constants[key] : 0)));
const zstdInitCParamsArray = new Uint32Array(kMaxZstdCParam + 1);

const kMaxZstdDParam = Math.max(...Object.keys(constants).map(key => (key.startsWith("ZSTD_d_") ? constants[key] : 0)));
const zstdInitDParamsArray = new Uint32Array(kMaxZstdDParam + 1);

// ---------------------------------------------------------------------------
// Handle creation - bare native handles, no Transform/EventEmitter overhead.
//
// Each factory accepts a processCallback (called from the threadpool
// completion path) and an onError handler.
// ---------------------------------------------------------------------------

/**
 * Create a bare Zlib handle (gzip, gunzip, deflate, inflate).
 * @returns {{ handle: object, writeState: Uint32Array, chunkSize: number }}
 */
function createZlibHandle(mode: number, options, processCallback: () => void, onError: OnError): CreatedHandle {
  // Validate all options before creating the native handle to avoid
  // "close before init" assertion if validation throws.
  const chunkSize = validateChunkSize(options);
  const windowBits = checkRangesOrGetDefault(
    options.windowBits,
    "options.windowBits",
    Z_MIN_WINDOWBITS,
    Z_MAX_WINDOWBITS,
    Z_DEFAULT_WINDOWBITS,
  );
  // Default compression level 4 (not Z_DEFAULT_COMPRESSION which maps to
  // level 6). Level 4 is ~1.5x faster with only ~5-10% worse compression
  // ratio - the sweet spot for streaming and HTTP content-encoding.
  const level = checkRangesOrGetDefault(options.level, "options.level", Z_MIN_LEVEL, Z_MAX_LEVEL, 4);
  // memLevel 9 uses ~128KB more memory than 8 but provides faster hash
  // lookups during compression. Negligible memory cost for the speed gain.
  const memLevel = checkRangesOrGetDefault(options.memLevel, "options.memLevel", Z_MIN_MEMLEVEL, Z_MAX_MEMLEVEL, 9);
  const strategy = checkRangesOrGetDefault(
    options.strategy,
    "options.strategy",
    Z_DEFAULT_STRATEGY,
    Z_FIXED,
    Z_DEFAULT_STRATEGY,
  );
  const dictionary = validateDictionary(options.dictionary);

  const handle = new NativeZlib(mode);
  const writeState = new Uint32Array(2);

  handle.onerror = onError;
  handle.init(windowBits, level, memLevel, strategy, writeState, processCallback, dictionary);

  return { __proto__: null, handle, writeState, chunkSize };
}

/**
 * Create a bare Brotli handle.
 * @returns {{ handle: object, writeState: Uint32Array, chunkSize: number }}
 */
function createBrotliHandle(mode: number, options, processCallback: () => void, onError: OnError): CreatedHandle {
  // Validate before creating native handle.
  const chunkSize = validateChunkSize(options);
  const dictionary = validateDictionary(options.dictionary);
  validateParams(options.params, kMaxBrotliParam, key => $ERR_BROTLI_INVALID_PARAM(key));

  const handle = new NativeBrotli(mode);
  const writeState = new Uint32Array(2);

  brotliInitParamsArray.fill(-1);
  // Streaming-appropriate defaults: quality 6 (not 11) and lgwin 20 (1MB,
  // not 4MB). Quality 11 is intended for offline/build-time compression
  // and allocates ~400MB of internal state. Quality 6 is ~10x faster with
  // only ~10-15% worse compression ratio - the standard for dynamic HTTP
  // content-encoding (nginx, Caddy, Cloudflare all use 4-6).
  if (mode === BROTLI_ENCODE) {
    brotliInitParamsArray[constants.BROTLI_PARAM_QUALITY] = 6;
    brotliInitParamsArray[constants.BROTLI_PARAM_LGWIN] = 20;
  }
  const params = options.params;
  if (params) {
    // User-supplied params override the defaults above.
    const keys = Object.keys(params);
    for (let i = 0; i < keys.length; i++) {
      const key = +keys[i];
      brotliInitParamsArray[key] = params[keys[i]];
    }
  }

  handle.onerror = onError;
  if (!handle.init(brotliInitParamsArray, writeState, processCallback, dictionary)) {
    throw $ERR_ZLIB_INITIALIZATION_FAILED();
  }

  return { __proto__: null, handle, writeState, chunkSize };
}

/**
 * Create a bare Zstd handle.
 * @returns {{ handle: object, writeState: Uint32Array, chunkSize: number }}
 */
function createZstdHandle(mode: number, options, processCallback: () => void, onError: OnError): CreatedHandle {
  const isCompress = mode === ZSTD_COMPRESS;

  // Validate before creating native handle.
  const chunkSize = validateChunkSize(options);
  const dictionary = validateDictionary(options.dictionary);
  const maxParam = isCompress ? kMaxZstdCParam : kMaxZstdDParam;
  validateParams(options.params, maxParam, key => $ERR_ZSTD_INVALID_PARAM(key));

  const pledgedSrcSize = options.pledgedSrcSize;

  const handle = new NativeZstd(mode);
  const writeState = new Uint32Array(2);

  const initArray = isCompress ? zstdInitCParamsArray : zstdInitDParamsArray;
  initArray.fill(-1);
  const params = options.params;
  if (params) {
    const keys = Object.keys(params);
    for (let i = 0; i < keys.length; i++) {
      const key = +keys[i];
      initArray[key] = params[keys[i]];
    }
  }

  handle.onerror = onError;
  handle.init(initArray, pledgedSrcSize, writeState, processCallback, dictionary);

  return { __proto__: null, handle, writeState, chunkSize };
}

// ---------------------------------------------------------------------------
// Core: makeZlibTransform
//
// Uses async handle.write() so compression runs on the threadpool.
// The generator manually iterates the source with pre-reading: the next
// upstream read+transform is started before awaiting the current compression,
// so I/O and upstream work overlap with threadpool compression.
// ---------------------------------------------------------------------------
function makeZlibTransform(createHandleFn: CreateHandle, processFlag: number, finishFlag: number) {
  return {
    __proto__: null,
    [kValidatedTransform]: true,
    transform: async function* (source: AsyncIterable<Batch>, options: { signal: AbortSignal }) {
      const { signal } = options;

      // Fail fast if already aborted - don't allocate a native handle.
      signal?.throwIfAborted();

      // ---- Per-invocation state shared with the write callback ----
      let outBuf;
      let outOffset = 0;
      let chunkSize: number;
      let pending: Uint8Array[] = [];
      let pendingBytes = 0;

      // Current write operation state (read by the callback for looping).
      let resolveWrite: ((complete: boolean) => void) | undefined, rejectWrite: ((reason: unknown) => void) | undefined;
      let writeInput: Uint8Array, writeFlush: number;
      let writeInOff: number, writeAvailIn: number, writeAvailOutBefore: number;

      // processCallback: called from the threadpool completion path when
      // compression completes. Collects output, loops if the engine
      // has more output to produce (availOut === 0), then resolves the
      // promise when all output for this input chunk is collected.
      function onWriteComplete(uncounted = 0) {
        const availOut = writeState[0];
        const availInAfter = writeState[1] + uncounted;
        const have = writeAvailOutBefore - availOut;
        const bufferExhausted = availOut === 0 || outOffset + have >= chunkSize;

        if (have > 0) {
          if (bufferExhausted && outOffset === 0) {
            // Entire buffer filled from start - yield directly, no copy.
            pending.push(outBuf);
          } else if (bufferExhausted) {
            // Tail of buffer filled and buffer is being replaced -
            // subarray is safe since outBuf reference is overwritten below.
            pending.push(outBuf.subarray(outOffset, outOffset + have));
          } else {
            // Partial fill, buffer will be reused - must copy.
            pending.push(Uint8ArraySlice.$call(outBuf, outOffset, outOffset + have));
          }
          pendingBytes += have;
          outOffset += have;
        }

        // Reallocate output buffer if exhausted.
        if (bufferExhausted) {
          outBuf = Buffer.allocUnsafe(chunkSize);
          outOffset = 0;
        }

        if (availOut === 0) {
          // Engine has more output - but if aborted, don't loop.
          if (!resolveWrite) return;

          const consumed = writeAvailIn - availInAfter;
          writeInOff += consumed;
          writeAvailIn = availInAfter;
          writeAvailOutBefore = chunkSize - outOffset;

          if (pendingBytes >= BATCH_HWM) {
            const resolve = resolveWrite;
            resolveWrite = undefined;
            rejectWrite = undefined;
            resolve!(false);
            return;
          }

          handle.write(writeFlush, writeInput, writeInOff, writeAvailIn, outBuf, outOffset, writeAvailOutBefore);
          return; // Will call onWriteComplete again.
        }

        // All input consumed and output collected.
        handle.buffer = null;
        const resolve = resolveWrite;
        resolveWrite = undefined;
        rejectWrite = undefined;
        if (resolve) resolve(true);
      }

      // onError: called by the engine when it encounters an error.
      // Fires instead of onWriteComplete - reject the promise.
      function onError(message: string, errno: number, code: string) {
        const error = genericNodeError(message, { __proto__: null, errno, code });
        error.errno = errno;
        error.code = code;
        const reject = rejectWrite;
        resolveWrite = undefined;
        rejectWrite = undefined;
        if (reject) reject(error);
      }

      // ---- Create the handle with our callbacks ----
      const result = createHandleFn(onWriteComplete, onError);
      const handle = result.handle;
      const writeState = result.writeState;
      chunkSize = result.chunkSize;
      outBuf = Buffer.allocUnsafe(chunkSize);

      // Abort handler: reject any in-flight threadpool operation so the
      // generator doesn't block waiting for compression to finish.
      const onAbort = () => {
        const reject = rejectWrite;
        resolveWrite = undefined;
        rejectWrite = undefined;
        if (reject) {
          reject(signal.reason);
        }
      };
      signal.addEventListener("abort", onAbort, { __proto__: null, once: true });

      function continueInputAsync() {
        const { promise, resolve, reject } = Promise.withResolvers<boolean>();
        resolveWrite = resolve;
        rejectWrite = reject;
        writeAvailOutBefore = chunkSize - outOffset;

        handle.write(writeFlush, writeInput, writeInOff, writeAvailIn, outBuf, outOffset, writeAvailOutBefore);
        return promise;
      }

      // Dispatch input to the threadpool and return a promise.
      function processInputAsync(input, flushFlag) {
        writeInput = input;
        writeFlush = flushFlag;
        writeInOff = 0;
        writeAvailIn = input.byteLength;

        // Keep input alive while the threadpool references it.
        handle.buffer = input;
        return continueInputAsync();
      }

      function drainBatch() {
        if (pendingBytes <= BATCH_HWM) {
          // Swap instead of splice - avoids copying the array.
          const batch = pending;
          pending = [];
          pendingBytes = 0;
          return batch;
        }
        const batch: Uint8Array[] = [];
        let batchBytes = 0;
        while (pending.length > 0 && batchBytes < BATCH_HWM) {
          const buf = pending.shift()!;
          batch.push(buf);
          const len = buf.byteLength;
          batchBytes += len;
          pendingBytes -= len;
        }
        return batch;
      }

      async function* processInputBatches(input, flushFlag) {
        let complete = await processInputAsync(input, flushFlag);
        while (!complete) {
          while (pendingBytes >= BATCH_HWM) {
            yield drainBatch();
          }
          signal?.throwIfAborted();
          complete = await continueInputAsync();
        }
      }

      let finalized = false;

      const iter = source[Symbol.asyncIterator]();
      const nextMethod = iter.next;
      let returnMethod;
      try {
        returnMethod = iter.return;
      } catch {
        // Ignore cleanup-method access failures.
      }

      function readNext() {
        const result = Promise.$resolve(nextMethod.$call(iter)).$then(undefined, undefined);
        $pokePromiseAsHandled(result);
        return result;
      }

      try {
        // Manually iterate the source so we can pre-read: calling
        // iter.next() starts the upstream read + transform
        // before we await the current compression on the threadpool.
        let nextResult = readNext();

        while (true) {
          const { value: chunks, done } = await nextResult;
          if (done) break;

          signal?.throwIfAborted();

          if (chunks === null) {
            // Flush signal - finalize the engine.
            if (!finalized) {
              finalized = true;
              for await (const batch of processInputBatches(kEmpty, finishFlag)) {
                yield batch;
              }
              while (pending.length > 0) {
                yield drainBatch();
              }
            }
            nextResult = readNext();
            continue;
          }

          // Pre-read: start upstream I/O + transform for the NEXT batch
          // while we compress the current batch on the threadpool.
          nextResult = readNext();

          for (let i = 0; i < chunks.length; i++) {
            for await (const batch of processInputBatches(chunks[i], processFlag)) {
              yield batch;
            }
          }

          if (pendingBytes >= BATCH_HWM) {
            while (pending.length > 0 && pendingBytes >= BATCH_HWM) {
              yield drainBatch();
            }
          }
          if (pending.length > 0) {
            yield drainBatch();
          }
        }

        // Source ended - finalize if not already done by a null signal.
        if (!finalized && !signal.aborted) {
          finalized = true;
          for await (const batch of processInputBatches(kEmpty, finishFlag)) {
            yield batch;
          }
          while (pending.length > 0) {
            yield drainBatch();
          }
        }
      } finally {
        signal.removeEventListener("abort", onAbort);
        handle.close();
        // Do not await return(): an async generator queues it behind any
        // outstanding next(), which is allowed to remain pending forever.
        if (typeof returnMethod === "function") {
          try {
            const returned = returnMethod.$call(iter);
            const cleanup = Promise.$resolve(returned).$then(undefined, undefined);
            $pokePromiseAsHandled(cleanup);
          } catch {
            // Cleanup errors cannot replace the transform's completion.
          }
        }
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Core: makeZlibTransformSync
//
// Synchronous counterpart to makeZlibTransform. Uses handle.writeSync()
// which runs compression directly on the main thread (no threadpool).
// Returns a stateful sync transform (generator function).
// ---------------------------------------------------------------------------
function makeZlibTransformSync(createHandleFn: CreateHandle, processFlag: number, finishFlag: number) {
  return {
    __proto__: null,
    transform: function* (source: Iterable<Batch>) {
      // The processCallback is never called in sync mode, but handle.init()
      // requires it. Pass a no-op.
      let error: NodeJS.ErrnoException | null = null;
      function onError(message: string, errno: number, code: string) {
        error = genericNodeError(message, { __proto__: null, errno, code });
        error.errno = errno;
        error.code = code;
      }

      const result = createHandleFn(() => {}, onError);
      const handle = result.handle;
      const writeState = result.writeState;
      const chunkSize = result.chunkSize;
      let outBuf = Buffer.allocUnsafe(chunkSize);
      let outOffset = 0;
      let pending: Uint8Array[] = [];
      let pendingBytes = 0;

      function processSyncInput(input: Uint8Array, flushFlag: number) {
        let inOff = 0;
        let availIn = input.byteLength;
        let availOutBefore = chunkSize - outOffset;

        let uncounted = handle.writeSync(flushFlag, input, inOff, availIn, outBuf, outOffset, availOutBefore);
        if (error) throw error;

        while (true) {
          const availOut = writeState[0];
          const availInAfter = writeState[1] + (uncounted ?? 0);
          const have = availOutBefore - availOut;
          const bufferExhausted = availOut === 0 || outOffset + have >= chunkSize;

          if (have > 0) {
            if (bufferExhausted && outOffset === 0) {
              // Entire buffer filled - yield directly, no copy.
              pending.push(outBuf);
            } else if (bufferExhausted) {
              // Tail filled, buffer being replaced - subarray is safe.
              pending.push(outBuf.subarray(outOffset, outOffset + have));
            } else {
              // Partial fill, buffer reused - must copy.
              pending.push(Uint8ArraySlice.$call(outBuf, outOffset, outOffset + have));
            }
            pendingBytes += have;
            outOffset += have;
          }

          if (bufferExhausted) {
            outBuf = Buffer.allocUnsafe(chunkSize);
            outOffset = 0;
          }

          if (availOut === 0) {
            // Engine has more output - loop.
            const consumed = availIn - availInAfter;
            inOff += consumed;
            availIn = availInAfter;
            availOutBefore = chunkSize - outOffset;

            uncounted = handle.writeSync(flushFlag, input, inOff, availIn, outBuf, outOffset, availOutBefore);
            if (error) throw error;
            continue;
          }

          // All input consumed.
          break;
        }
      }

      function drainBatch() {
        if (pendingBytes <= BATCH_HWM) {
          const batch = pending;
          pending = [];
          pendingBytes = 0;
          return batch;
        }
        const batch: Uint8Array[] = [];
        let batchBytes = 0;
        while (pending.length > 0 && batchBytes < BATCH_HWM) {
          const buf = pending.shift()!;
          const len = buf.byteLength;
          batch.push(buf);
          batchBytes += len;
          pendingBytes -= len;
        }
        return batch;
      }

      try {
        for (const batch of source) {
          if (batch === null) {
            // Flush signal - finalize the engine.
            processSyncInput(Buffer.alloc(0), finishFlag);
            while (pending.length > 0) {
              yield drainBatch();
            }
            continue;
          }

          for (let i = 0; i < batch.length; i++) {
            processSyncInput(batch[i], processFlag);
          }

          if (pendingBytes >= BATCH_HWM) {
            while (pending.length > 0 && pendingBytes >= BATCH_HWM) {
              yield drainBatch();
            }
          }
          if (pending.length > 0) {
            yield drainBatch();
          }
        }
      } finally {
        handle.close();
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Async compression factories
// ---------------------------------------------------------------------------

const kNullPrototype = { __proto__: null };

function compressGzip(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform((cb, onErr) => createZlibHandle(GZIP, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function compressDeflate(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform((cb, onErr) => createZlibHandle(DEFLATE, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function compressBrotli(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform(
    (cb, onErr) => createBrotliHandle(BROTLI_ENCODE, options, cb, onErr),
    BROTLI_OPERATION_PROCESS,
    BROTLI_OPERATION_FINISH,
  );
}

function compressZstd(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform(
    (cb, onErr) => createZstdHandle(ZSTD_COMPRESS, options, cb, onErr),
    ZSTD_e_continue,
    ZSTD_e_end,
  );
}

// ---------------------------------------------------------------------------
// Decompression factories
// ---------------------------------------------------------------------------

function decompressGzip(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform((cb, onErr) => createZlibHandle(GUNZIP, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function decompressDeflate(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform((cb, onErr) => createZlibHandle(INFLATE, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function decompressBrotli(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform(
    (cb, onErr) => createBrotliHandle(BROTLI_DECODE, options, cb, onErr),
    BROTLI_OPERATION_PROCESS,
    BROTLI_OPERATION_FINISH,
  );
}

function decompressZstd(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransform(
    (cb, onErr) => createZstdHandle(ZSTD_DECOMPRESS, options, cb, onErr),
    ZSTD_e_continue,
    ZSTD_e_end,
  );
}

// ---------------------------------------------------------------------------
// Sync compression factories
// ---------------------------------------------------------------------------

function compressGzipSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync((cb, onErr) => createZlibHandle(GZIP, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function compressDeflateSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync((cb, onErr) => createZlibHandle(DEFLATE, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function compressBrotliSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync(
    (cb, onErr) => createBrotliHandle(BROTLI_ENCODE, options, cb, onErr),
    BROTLI_OPERATION_PROCESS,
    BROTLI_OPERATION_FINISH,
  );
}

function compressZstdSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync(
    (cb, onErr) => createZstdHandle(ZSTD_COMPRESS, options, cb, onErr),
    ZSTD_e_continue,
    ZSTD_e_end,
  );
}

// ---------------------------------------------------------------------------
// Sync decompression factories
// ---------------------------------------------------------------------------

function decompressGzipSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync((cb, onErr) => createZlibHandle(GUNZIP, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function decompressDeflateSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync((cb, onErr) => createZlibHandle(INFLATE, options, cb, onErr), Z_NO_FLUSH, Z_FINISH);
}

function decompressBrotliSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync(
    (cb, onErr) => createBrotliHandle(BROTLI_DECODE, options, cb, onErr),
    BROTLI_OPERATION_PROCESS,
    BROTLI_OPERATION_FINISH,
  );
}

function decompressZstdSync(options = kNullPrototype) {
  validateObject(options, "options");
  return makeZlibTransformSync(
    (cb, onErr) => createZstdHandle(ZSTD_DECOMPRESS, options, cb, onErr),
    ZSTD_e_continue,
    ZSTD_e_end,
  );
}

export default {
  compressBrotli,
  compressBrotliSync,
  compressDeflate,
  compressDeflateSync,
  compressGzip,
  compressGzipSync,
  compressZstd,
  compressZstdSync,
  decompressBrotli,
  decompressBrotliSync,
  decompressDeflate,
  decompressDeflateSync,
  decompressGzip,
  decompressGzipSync,
  decompressZstd,
  decompressZstdSync,
};
