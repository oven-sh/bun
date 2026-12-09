// From Bun's src/js/node/zlib by tools/port-node.ts
"use strict";
const { $ERR_BROTLI_INVALID_PARAM, $ERR_BUFFER_TOO_LARGE, $ERR_INVALID_ARG_TYPE, $ERR_OUT_OF_RANGE, $ERR_STREAM_WRITE_AFTER_END, $ERR_ZLIB_INITIALIZATION_FAILED, $ERR_ZSTD_INVALID_PARAM, $isObject, $isTypedArrayView, $natives, $toClass } = require("internal/node-natives");
var BufferModule = require("buffer"), crc32 = $natives.crc32, NativeZlib = $natives.NativeZlib, NativeBrotli = $natives.NativeBrotli, NativeZstd = $natives.NativeZstd, ObjectKeys = Object.keys, ArrayPrototypePush = Array.prototype.push, { defineProperty: ObjectDefineProperty, defineProperties: ObjectDefineProperties, freeze: ObjectFreeze } = Object, ReflectDefineProperty = Reflect.defineProperty, TypedArrayPrototypeFill = Uint8Array.prototype.fill, ArrayPrototypeForEach = Array.prototype.forEach, { isNaN: NumberIsNaN, isInteger: NumberIsInteger } = Number, MathMax = Math.max, { isAnyArrayBuffer, isArrayBufferView } = require("util/types"), kMaxLength;
binding.whenAskedFor(() => void (kMaxLength = BufferModule.kMaxLength));
var { Transform, finished } = require("stream"), owner_symbol = Symbol("owner_symbol"), {
  checkRangesOrGetDefault,
  clampZlibChunkSize,
  validateFunction,
  validateFiniteNumber
} = require("internal/bun/validators"), kFlushFlag = Symbol("kFlushFlag"), kAfterFlush = Symbol("kAfterFlush"), kError = Symbol("kError"), kFlushBound = Symbol("kFlushBound"), kAllInput = Symbol("kAllInput"), kHasWrittenAll = Symbol("kHasWrittenAll"), { zlib: constants } = process.binding("constants"), {
  Z_NO_FLUSH,
  Z_BLOCK,
  Z_PARTIAL_FLUSH,
  Z_SYNC_FLUSH,
  Z_FULL_FLUSH,
  Z_FINISH,
  Z_MIN_CHUNK,
  Z_MIN_WINDOWBITS,
  Z_MAX_WINDOWBITS,
  Z_MIN_LEVEL,
  Z_MAX_LEVEL,
  Z_MIN_MEMLEVEL,
  Z_MAX_MEMLEVEL,
  Z_DEFAULT_CHUNK,
  Z_DEFAULT_COMPRESSION,
  Z_DEFAULT_STRATEGY,
  Z_DEFAULT_WINDOWBITS,
  Z_DEFAULT_MEMLEVEL,
  Z_FIXED,
  DEFLATE,
  DEFLATERAW,
  INFLATE,
  INFLATERAW,
  GZIP,
  GUNZIP,
  UNZIP,
  BROTLI_DECODE,
  BROTLI_ENCODE,
  ZSTD_COMPRESS,
  ZSTD_DECOMPRESS,
  BROTLI_OPERATION_PROCESS,
  BROTLI_OPERATION_FLUSH,
  BROTLI_OPERATION_FINISH,
  BROTLI_OPERATION_EMIT_METADATA,
  ZSTD_e_continue,
  ZSTD_e_flush,
  ZSTD_e_end
} = constants, codes = {
  Z_OK: constants.Z_OK,
  Z_STREAM_END: constants.Z_STREAM_END,
  Z_NEED_DICT: constants.Z_NEED_DICT,
  Z_ERRNO: constants.Z_ERRNO,
  Z_STREAM_ERROR: constants.Z_STREAM_ERROR,
  Z_DATA_ERROR: constants.Z_DATA_ERROR,
  Z_MEM_ERROR: constants.Z_MEM_ERROR,
  Z_BUF_ERROR: constants.Z_BUF_ERROR,
  Z_VERSION_ERROR: constants.Z_VERSION_ERROR
};
for (let ckey of ObjectKeys(codes))
  codes[codes[ckey]] = ckey;
function isForHandleAlone(opts) {
  if (opts === void 0)
    return !0;
  if (!$isObject(opts))
    return !1;
  for (let key in opts)
    switch (key) {
      case "level":
      case "params":
      case "windowBits":
      case "memLevel":
      case "strategy":
      case "dictionary":
      case "pledgedSrcSize":
      case "chunkSize":
      case "maxOutputLength":
      case "info":
        break;
      default:
        return !1;
    }
  return opts.flush === void 0 && opts.finishFlush === void 0;
}
var kMaxChunkSizeAtOnce = 8388608;
function zlibBuffer(engine, buffer, callback, opts) {
  if (validateFunction(callback, "callback"), isArrayBufferView(buffer))
    buffer = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  else if (isAnyArrayBuffer(buffer))
    buffer = Buffer.from(buffer);
  if (engine.buffers = null, engine.nread = 0, engine.cb = callback, engine._chunkSize <= kMaxChunkSizeAtOnce && !engine._info && isForHandleAlone(opts) && addsNoInput(engine)) {
    if (typeof buffer === "string")
      buffer = Buffer.from(buffer);
    engine[kAllInput] = buffer;
  }
  engine.on("data", zlibBufferOnData), engine.on("error", zlibBufferOnError), engine.on("end", zlibBufferOnEnd), engine.end(buffer);
}
var emptyOutBuffer = Buffer.from(new ArrayBuffer);
function ignoreResult() {}
function takeCallback(engine) {
  let callback = engine.cb;
  return engine.cb = ignoreResult, engine.buffers = null, engine._outBuffer = emptyOutBuffer, callback;
}
function zlibBufferOnData(chunk) {
  if (!this.buffers)
    this.buffers = [chunk];
  else
    ArrayPrototypePush.call(this.buffers, chunk);
  this.nread += chunk.length;
  let maxOutputLength = this._maxOutputLength;
  if (this.nread > maxOutputLength)
    this.close(), this.removeAllListeners("end"), takeCallback(this).call(this, $ERR_BUFFER_TOO_LARGE(maxOutputLength));
}
function zlibBufferOnError(err) {
  this.removeAllListeners("end"), takeCallback(this).call(this, err);
}
function zlibBufferOnEnd() {
  let buf;
  if (this.nread === 0)
    buf = Buffer.alloc(0);
  else {
    let bufs = this.buffers;
    buf = bufs.length === 1 ? bufs[0] : Buffer.concat(bufs, this.nread);
  }
  this.close();
  let callback = takeCallback(this);
  if (this._info)
    callback.call(this, null, { buffer: buf, engine: this });
  else
    callback.call(this, null, buf);
}
var idleHandles = Array.from({ __proto__: null, length: 12 }), unusedWriteState = new Uint32Array(2);
function zlibBufferSyncAtOnce(Handle, init, mode, buffer, opts) {
  let maxOutputLength = kMaxLength;
  if (opts !== void 0) {
    if (!isForHandleAlone(opts) || opts.info)
      return;
    let { chunkSize = Z_DEFAULT_CHUNK, maxOutputLength: max = kMaxLength } = opts;
    if (typeof chunkSize !== "number" || !(chunkSize >= Z_MIN_CHUNK && chunkSize <= kMaxChunkSizeAtOnce))
      return;
    if (typeof max !== "number" || !(max >= 1 && max <= kMaxLength))
      return;
    maxOutputLength = max;
  }
  if (typeof buffer !== "string" && !$isTypedArrayView(buffer)) {
    if (!isAnyArrayBuffer(buffer))
      return;
    buffer = Buffer.from(buffer);
  }
  let handle = idleHandles[mode] ?? new Handle(mode);
  idleHandles[mode] = void 0, init(handle, opts, mode, unusedWriteState);
  let output = handle.writeAllSync(buffer, maxOutputLength);
  return idleHandles[mode] = handle, output;
}
function zlibBufferSync(engine, buffer) {
  if (typeof buffer === "string")
    buffer = Buffer.from(buffer);
  else if (!isArrayBufferView(buffer))
    if (isAnyArrayBuffer(buffer))
      buffer = Buffer.from(buffer);
    else
      throw $ERR_INVALID_ARG_TYPE("buffer", "string, Buffer, TypedArray, DataView, or ArrayBuffer", buffer);
  if (buffer = processChunkSync(engine, buffer, engine._finishFlushFlag), engine._info)
    return { buffer, engine };
  return buffer;
}
function zlibOnError(message, errno, code) {
  let self = this[owner_symbol], error = Error(message);
  error.errno = errno, error.code = code, self.destroy(error), self[kError] = error;
}
var FLUSH_BOUND = [
  [Z_NO_FLUSH, Z_BLOCK],
  [BROTLI_OPERATION_PROCESS, BROTLI_OPERATION_EMIT_METADATA],
  [ZSTD_e_continue, ZSTD_e_end]
], FLUSH_BOUND_IDX_NORMAL = 0, FLUSH_BOUND_IDX_BROTLI = 1, FLUSH_BOUND_IDX_ZSTD = 2;
function ZlibBase(opts, mode, handle, { flush, finishFlush, fullFlush }) {
  let chunkSize = Z_DEFAULT_CHUNK, maxOutputLength = kMaxLength, flushBoundIdx;
  if (mode === BROTLI_ENCODE || mode === BROTLI_DECODE)
    flushBoundIdx = FLUSH_BOUND_IDX_BROTLI;
  else if (mode === ZSTD_COMPRESS || mode === ZSTD_DECOMPRESS)
    flushBoundIdx = FLUSH_BOUND_IDX_ZSTD;
  else
    flushBoundIdx = FLUSH_BOUND_IDX_NORMAL;
  if (opts) {
    if (chunkSize = opts.chunkSize, !validateFiniteNumber(chunkSize, "options.chunkSize"))
      chunkSize = Z_DEFAULT_CHUNK;
    else if (chunkSize < Z_MIN_CHUNK)
      throw $ERR_OUT_OF_RANGE("options.chunkSize", `>= ${Z_MIN_CHUNK}`, chunkSize);
    else
      chunkSize = clampZlibChunkSize(chunkSize);
    if (flush = checkRangesOrGetDefault(opts.flush, "options.flush", FLUSH_BOUND[flushBoundIdx][0], FLUSH_BOUND[flushBoundIdx][1], flush), finishFlush = checkRangesOrGetDefault(opts.finishFlush, "options.finishFlush", FLUSH_BOUND[flushBoundIdx][0], FLUSH_BOUND[flushBoundIdx][1], finishFlush), maxOutputLength = checkRangesOrGetDefault(opts.maxOutputLength, "options.maxOutputLength", 1, kMaxLength, kMaxLength), opts.encoding || opts.objectMode || opts.writableObjectMode)
      opts = { ...opts }, opts.encoding = null, opts.objectMode = !1, opts.writableObjectMode = !1;
  }
  Transform.apply(this, [{ autoDestroy: !0, ...opts }]), this[kError] = null, this[kAllInput] = void 0, this[kHasWrittenAll] = !1, this.bytesWritten = 0, this._handle = handle, handle[owner_symbol] = this, handle.onerror = zlibOnError, this._outBuffer = Buffer.allocUnsafe(chunkSize), this._outOffset = 0, this._chunkSize = chunkSize, this._defaultFlushFlag = flush, this._finishFlushFlag = finishFlush, this._defaultFullFlushFlag = fullFlush, this._info = opts && opts.info, this._maxOutputLength = maxOutputLength;
}
$toClass(ZlibBase, "ZlibBase", Transform);
ZlibBase.prototype[kFlushBound] = FLUSH_BOUND[FLUSH_BOUND_IDX_NORMAL];
ObjectDefineProperty(ZlibBase.prototype, "_closed", {
  configurable: !0,
  enumerable: !0,
  get() {
    return !this._handle;
  }
});
ObjectDefineProperty(ZlibBase.prototype, "bytesRead", {
  configurable: !0,
  get: function() {
    return this.bytesWritten;
  },
  set: function(value) {
    this.bytesWritten = value;
  }
});
ZlibBase.prototype.reset = function() {
  return this._handle.reset();
};
ZlibBase.prototype._flush = function(callback) {
  this._transform(Buffer.alloc(0), "", callback);
};
ZlibBase.prototype._final = function(callback) {
  callback();
};
var flushiness = [], kFlushFlagList = [Z_NO_FLUSH, Z_BLOCK, Z_PARTIAL_FLUSH, Z_SYNC_FLUSH, Z_FULL_FLUSH, Z_FINISH];
for (let i = 0;i < kFlushFlagList.length; i++)
  flushiness[kFlushFlagList[i]] = i;
function maxFlush(a, b) {
  return flushiness[a] > flushiness[b] ? a : b;
}
var kFlushBuffers = [];
{
  let dummyArrayBuffer = new ArrayBuffer;
  for (let flushFlag of kFlushFlagList)
    kFlushBuffers[flushFlag] = Buffer.from(dummyArrayBuffer), kFlushBuffers[flushFlag][kFlushFlag] = flushFlag;
}
ZlibBase.prototype.flush = function(kind, callback) {
  if (typeof kind === "function" || kind === void 0 && !callback)
    callback = kind, kind = this._defaultFullFlushFlag;
  if (this.writableFinished) {
    if (callback)
      process.nextTick(callback);
  } else if (this.writableEnded) {
    if (callback)
      this.once("end", callback);
  } else {
    if (!this.destroyed) {
      kind = kFlushBuffers[kind]?.[kFlushFlag] ?? kind;
      let flushBound = this[kFlushBound];
      kind = checkRangesOrGetDefault(kind, "kind", flushBound[0], flushBound[1], this._defaultFullFlushFlag);
    }
    this.write(kFlushBuffers[kind], "", callback);
  }
};
ZlibBase.prototype.close = function(callback) {
  if (callback)
    finished(this, callback);
  this.destroy();
};
ZlibBase.prototype._destroy = function(err, callback) {
  _close(this), callback(err);
};
ZlibBase.prototype._transform = function(chunk, encoding, cb) {
  if (this[kHasWrittenAll])
    return process.nextTick(cb, chunk.byteLength === 0 ? void 0 : $ERR_STREAM_WRITE_AFTER_END());
  let allInput = this[kAllInput];
  if (allInput !== void 0) {
    if (this[kAllInput] = void 0, chunk === allInput)
      return processAll(this, chunk, cb);
  }
  let flushFlag = this._defaultFlushFlag;
  if (typeof chunk[kFlushFlag] === "number")
    flushFlag = chunk[kFlushFlag];
  if (this.writableEnded && this.writableLength === chunk.byteLength)
    flushFlag = maxFlush(flushFlag, this._finishFlushFlag);
  processChunk(this, chunk, flushFlag, cb);
};
var { _transform, _flush, _final } = ZlibBase.prototype;
function addsNoInput(engine) {
  let { end, _write } = Transform.prototype;
  return engine._transform === _transform && engine._flush === _flush && engine._final === _final && engine._write === _write && engine.end === end;
}
ZlibBase.prototype._processChunk = function(chunk, flushFlag, cb) {
  if (typeof cb === "function")
    processChunk(this, chunk, flushFlag, cb);
  else
    return processChunkSync(this, chunk, flushFlag);
};
function takeOutput(buffer, offset, have) {
  if (offset === 0 && have === buffer.byteLength)
    return buffer;
  if (have <= Z_DEFAULT_CHUNK && NumberIsInteger(offset) && NumberIsInteger(have))
    return Buffer.copyBytesFrom(buffer, offset, have);
  return buffer.slice(offset, offset + have);
}
function processChunkSync(self, chunk, flushFlag) {
  let availInBefore = chunk.byteLength, availOutBefore = self._chunkSize - self._outOffset, inOff = 0, availOutAfter, availInAfter, buffers = [], nread = 0, inputRead = 0, { _writeState: state, _handle: handle, _outBuffer: buffer, _outOffset: offset, _chunkSize: chunkSize } = self, error;
  self.on("error", function onError(er) {
    error = er;
  });
  while (!0) {
    let uncounted = handle.writeSync(flushFlag, chunk, inOff, availInBefore, buffer, offset, availOutBefore);
    if (error) {
      if (typeof error === "string")
        error = Error(error);
      else if (!Error.isError(error))
        error = Error(String(error));
      throw error;
    } else if (self[kError])
      throw self[kError];
    availOutAfter = state[0], availInAfter = state[1] + (uncounted ?? 0);
    let inDelta = availInBefore - availInAfter;
    inputRead += inDelta;
    let have = availOutBefore - availOutAfter;
    if (have > 0) {
      let out = takeOutput(buffer, offset, have);
      offset += have, ArrayPrototypePush.call(buffers, out), nread += out.byteLength;
      let maxOutputLength = self._maxOutputLength;
      if (nread > maxOutputLength)
        throw _close(self), $ERR_BUFFER_TOO_LARGE(maxOutputLength);
    }
    if (availOutAfter === 0 || offset >= chunkSize)
      availOutBefore = chunkSize, offset = 0, buffer = Buffer.allocUnsafe(chunkSize);
    if (availOutAfter === 0)
      inOff += inDelta, availInBefore = availInAfter;
    else
      break;
  }
  if (self.bytesWritten = inputRead, _close(self), nread === 0)
    return Buffer.alloc(0);
  return buffers.length === 1 ? buffers[0] : Buffer.concat(buffers, nread);
}
function processChunk(self, chunk, flushFlag, cb) {
  let handle = self._handle;
  if (!handle)
    return process.nextTick(cb);
  handle.buffer = chunk, handle.cb = cb, handle.availOutBefore = self._chunkSize - self._outOffset, handle.availInBefore = chunk.byteLength, handle.inOff = 0, handle.flushFlag = flushFlag, handle.write(flushFlag, chunk, 0, handle.availInBefore, self._outBuffer, self._outOffset, handle.availOutBefore, self._chunkSize);
}
function processAll(self, input, cb) {
  let handle = self._handle;
  if (!input.buffer.resizable && handle?.writeAll(input, self._maxOutputLength, processAllCallback))
    handle.buffer = input, handle.cb = cb;
  else
    processChunk(self, input, self instanceof BrotliCompress ? self._finishFlushFlag : self._defaultFlushFlag, cb);
}
function processAllCallback(output, read) {
  let self = this[owner_symbol], input = this.buffer;
  if (this.buffer = null, output === void 0)
    return processChunk(self, input, self._defaultFlushFlag, this.cb);
  if (self[kHasWrittenAll] = !0, self.bytesWritten = read, output.byteLength !== 0)
    self.push(output);
  this.cb();
}
function processCallback(uncounted = 0, fullChunk) {
  let handle = this, self = this[owner_symbol], state = self._writeState;
  if (self.destroyed) {
    this.buffer = null, this.cb();
    return;
  }
  let availOutAfter = state[0], availInAfter = state[1] + uncounted, inDelta = handle.availInBefore - availInAfter;
  self.bytesWritten += inDelta;
  let have = handle.availOutBefore - availOutAfter, streamBufferIsFull = !1;
  if (fullChunk)
    streamBufferIsFull = !self.push(fullChunk);
  else if (have > 0) {
    let out = takeOutput(self._outBuffer, self._outOffset, have);
    self._outOffset += have, streamBufferIsFull = !self.push(out);
  }
  let afterWrite = handle.afterWrite;
  if (afterWrite)
    handle.afterWrite = null, afterWrite();
  if (self.destroyed) {
    this.cb();
    return;
  }
  let chunkSize;
  if (availOutAfter === 0 || self._outOffset >= (chunkSize = self._chunkSize)) {
    if (chunkSize ??= self._chunkSize, handle.availOutBefore = chunkSize, self._outOffset = 0, fullChunk?.byteLength !== chunkSize)
      self._outBuffer = Buffer.allocUnsafe(chunkSize);
  }
  if (availOutAfter === 0) {
    if (handle.inOff += inDelta, handle.availInBefore = availInAfter, !streamBufferIsFull)
      this.write(handle.flushFlag, this.buffer, handle.inOff, handle.availInBefore, self._outBuffer, self._outOffset, self._chunkSize, self.readableLength > have ? 0 : handle.availOutBefore);
    else {
      let oldRead = self._read, buffer = this.buffer;
      this.buffer = null, self._read = (n) => {
        self._read = oldRead, this.buffer = buffer, this.write(handle.flushFlag, buffer, handle.inOff, handle.availInBefore, self._outBuffer, self._outOffset, self._chunkSize), self._read(n);
      };
    }
    return;
  }
  if (availInAfter > 0)
    self.push(null);
  let afterFlush = this.buffer[kAfterFlush];
  if (this.buffer = null, afterFlush)
    afterFlush();
  this.cb();
}
function _close(engine) {
  engine._handle?.close(), engine._handle = null;
}
function validateDictionary(dictionary) {
  if (dictionary === void 0 || isArrayBufferView(dictionary))
    return dictionary;
  if (isAnyArrayBuffer(dictionary))
    return Buffer.from(dictionary);
  throw $ERR_INVALID_ARG_TYPE("options.dictionary", ["Buffer", "TypedArray", "DataView", "ArrayBuffer"], dictionary);
}
var zlibDefaultOpts = {
  flush: Z_NO_FLUSH,
  finishFlush: Z_FINISH,
  fullFlush: Z_FULL_FLUSH
};
function initZlib(handle, opts, mode, writeState, stream) {
  let windowBits = Z_DEFAULT_WINDOWBITS, level = Z_DEFAULT_COMPRESSION, memLevel = Z_DEFAULT_MEMLEVEL, strategy = Z_DEFAULT_STRATEGY, dictionary;
  if (opts) {
    if ((opts.windowBits == null || opts.windowBits === 0) && (mode === INFLATE || mode === GUNZIP || mode === UNZIP))
      windowBits = 0;
    else {
      let min = Z_MIN_WINDOWBITS + (mode === GZIP ? 1 : 0);
      windowBits = checkRangesOrGetDefault(opts.windowBits, "options.windowBits", min, Z_MAX_WINDOWBITS, Z_DEFAULT_WINDOWBITS);
    }
    level = checkRangesOrGetDefault(opts.level, "options.level", Z_MIN_LEVEL, Z_MAX_LEVEL, Z_DEFAULT_COMPRESSION), memLevel = checkRangesOrGetDefault(opts.memLevel, "options.memLevel", Z_MIN_MEMLEVEL, Z_MAX_MEMLEVEL, Z_DEFAULT_MEMLEVEL), strategy = checkRangesOrGetDefault(opts.strategy, "options.strategy", Z_DEFAULT_STRATEGY, Z_FIXED, Z_DEFAULT_STRATEGY), dictionary = validateDictionary(opts.dictionary);
  }
  if (handle.init(windowBits, level, memLevel, strategy, writeState, processCallback, dictionary), stream)
    ZlibBase.apply(stream, [opts, mode, handle, zlibDefaultOpts]), stream._level = level, stream._strategy = strategy;
}
function initDeflateRaw(handle, opts, mode, state) {
  if (opts && opts.windowBits === 8)
    opts.windowBits = 9;
  initZlib(handle, opts, mode, state);
}
function Zlib(opts, mode) {
  initZlib(new NativeZlib(mode), opts, mode, this._writeState = new Uint32Array(2), this);
}
$toClass(Zlib, "Zlib", ZlibBase);
function paramsAfterFlushCallback(level, strategy, callback) {
  if (!this._handle)
    return;
  if (this._handle.params(level | 0, strategy | 0), !this.destroyed) {
    if (this._level = level, this._strategy = strategy, callback)
      callback();
  }
}
Zlib.prototype.params = function params(level, strategy, callback) {
  if (checkRangesOrGetDefault(level, "level", Z_MIN_LEVEL, Z_MAX_LEVEL), checkRangesOrGetDefault(strategy, "strategy", Z_DEFAULT_STRATEGY, Z_FIXED), this._level !== level || this._strategy !== strategy)
    if (this.writableEnded) {
      let apply = paramsAfterFlushCallback.bind(this, level, strategy, callback), handle = this._handle;
      if (!this.writableFinished)
        this.once("end", apply);
      else if (handle?.buffer) {
        let afterWrite = handle.afterWrite;
        handle.afterWrite = afterWrite ? () => (afterWrite(), apply()) : apply;
      } else
        process.nextTick(apply);
    } else {
      let flush = Buffer.alloc(0);
      flush[kFlushFlag] = Z_SYNC_FLUSH, flush[kAfterFlush] = paramsAfterFlushCallback.bind(this, level, strategy, void 0), this.write(flush, "", callback && (() => this.destroyed || callback()));
    }
  else
    process.nextTick(callback);
};
function Deflate(opts) {
  if (!(this instanceof Deflate))
    return new Deflate(opts);
  Zlib.apply(this, [opts, DEFLATE]);
}
$toClass(Deflate, "Deflate", Zlib);
function Inflate(opts) {
  if (!(this instanceof Inflate))
    return new Inflate(opts);
  Zlib.apply(this, [opts, INFLATE]);
}
$toClass(Inflate, "Inflate", Zlib);
function Gzip(opts) {
  if (!(this instanceof Gzip))
    return new Gzip(opts);
  Zlib.apply(this, [opts, GZIP]);
}
$toClass(Gzip, "Gzip", Zlib);
function Gunzip(opts) {
  if (!(this instanceof Gunzip))
    return new Gunzip(opts);
  Zlib.apply(this, [opts, GUNZIP]);
}
$toClass(Gunzip, "Gunzip", Zlib);
function DeflateRaw(opts) {
  if (opts && opts.windowBits === 8)
    opts.windowBits = 9;
  if (!(this instanceof DeflateRaw))
    return new DeflateRaw(opts);
  Zlib.apply(this, [opts, DEFLATERAW]);
}
$toClass(DeflateRaw, "DeflateRaw", Zlib);
function InflateRaw(opts) {
  if (!(this instanceof InflateRaw))
    return new InflateRaw(opts);
  Zlib.apply(this, [opts, INFLATERAW]);
}
$toClass(InflateRaw, "InflateRaw", Zlib);
function Unzip(opts) {
  if (!(this instanceof Unzip))
    return new Unzip(opts);
  Zlib.apply(this, [opts, UNZIP]);
}
$toClass(Unzip, "Unzip", Zlib);
function createSyncMethod(ctor, methodName, Handle, init, mode) {
  let fn = function(buffer, opts) {
    return zlibBufferSyncAtOnce(Handle, init, mode, buffer, opts) ?? zlibBufferSync(new ctor(opts), buffer);
  };
  return ObjectDefineProperty(fn, "name", { value: methodName }), fn;
}
function createAsyncMethod(ctor, methodName, prepareOpts) {
  let fn = function(buffer, opts, callback) {
    if (typeof opts === "function")
      callback = opts, opts = {};
    if (prepareOpts !== void 0)
      opts = prepareOpts(buffer, opts);
    return zlibBuffer(new ctor(opts), buffer, callback, opts);
  };
  return ObjectDefineProperty(fn, "name", { value: methodName }), fn;
}
function withPledgedSrcSize(buffer, opts) {
  if (opts?.pledgedSrcSize !== void 0)
    return opts;
  let pledgedSrcSize;
  if (typeof buffer === "string") {
    let encoding = opts?.defaultEncoding;
    if (encoding != null && encoding !== "utf8" && encoding !== "utf-8")
      return opts;
    pledgedSrcSize = Buffer.byteLength(buffer);
  } else if (isArrayBufferView(buffer) || isAnyArrayBuffer(buffer))
    pledgedSrcSize = buffer.byteLength;
  else
    return opts;
  return { __proto__: null, ...opts, pledgedSrcSize };
}
var kMaxBrotliParam = 9, brotliInitParamsArray = new Uint32Array(kMaxBrotliParam + 1), brotliDefaultOpts = {
  flush: BROTLI_OPERATION_PROCESS,
  finishFlush: BROTLI_OPERATION_FINISH,
  fullFlush: BROTLI_OPERATION_FLUSH
};
function initBrotli(handle, opts, mode, writeState) {
  if (TypedArrayPrototypeFill.call(brotliInitParamsArray, -1), opts?.params)
    ArrayPrototypeForEach.call(ObjectKeys(opts.params), (origKey) => {
      let key = +origKey;
      if (NumberIsNaN(key) || key < 0 || key > kMaxBrotliParam || (brotliInitParamsArray[key] | 0) !== -1)
        throw $ERR_BROTLI_INVALID_PARAM(origKey);
      let value = opts.params[origKey];
      if (typeof value !== "number" && typeof value !== "boolean")
        throw $ERR_INVALID_ARG_TYPE("options.params[key]", "number", opts.params[origKey]);
      brotliInitParamsArray[key] = +value;
    });
  let dictionary = validateDictionary(opts?.dictionary);
  if (!handle.init(brotliInitParamsArray, writeState, processCallback, dictionary))
    throw $ERR_ZLIB_INITIALIZATION_FAILED();
}
function Brotli(opts, mode) {
  let handle = new NativeBrotli(mode);
  initBrotli(handle, opts, mode, this._writeState = new Uint32Array(2)), ZlibBase.apply(this, [opts, mode, handle, brotliDefaultOpts]);
}
$toClass(Brotli, "Brotli", Zlib);
Brotli.prototype[kFlushBound] = FLUSH_BOUND[FLUSH_BOUND_IDX_BROTLI];
function BrotliCompress(opts) {
  if (!(this instanceof BrotliCompress))
    return new BrotliCompress(opts);
  Brotli.apply(this, [opts, BROTLI_ENCODE]);
}
$toClass(BrotliCompress, "BrotliCompress", Brotli);
function BrotliDecompress(opts) {
  if (!(this instanceof BrotliDecompress))
    return new BrotliDecompress(opts);
  Brotli.apply(this, [opts, BROTLI_DECODE]);
}
$toClass(BrotliDecompress, "BrotliDecompress", Brotli);
var zstdDefaultOpts = {
  flush: ZSTD_e_continue,
  finishFlush: ZSTD_e_end,
  fullFlush: ZSTD_e_flush
}, kMaxZstdCParam = MathMax(...ObjectKeys(constants).map((key) => key.startsWith("ZSTD_c_") ? constants[key] : 0)), zstdInitCParamsArray = new Uint32Array(kMaxZstdCParam + 1), kMaxZstdDParam = MathMax(...ObjectKeys(constants).map((key) => key.startsWith("ZSTD_d_") ? constants[key] : 0)), zstdInitDParamsArray = new Uint32Array(kMaxZstdDParam + 1), noZstdParams = new Uint32Array(0);
function initZstd(handle, opts, mode, writeState) {
  let initParamsArray = noZstdParams;
  if (opts?.params) {
    initParamsArray = mode === ZSTD_COMPRESS ? zstdInitCParamsArray : zstdInitDParamsArray;
    let maxParam = mode === ZSTD_COMPRESS ? kMaxZstdCParam : kMaxZstdDParam;
    initParamsArray.fill(-1), ObjectKeys(opts.params).forEach((origKey) => {
      let key = +origKey;
      if (NumberIsNaN(key) || key < 0 || key > maxParam || (initParamsArray[key] | 0) !== -1)
        throw $ERR_ZSTD_INVALID_PARAM(origKey);
      let value = opts.params[origKey];
      if (typeof value !== "number" && typeof value !== "boolean")
        throw $ERR_INVALID_ARG_TYPE("options.params[key]", "number", opts.params[origKey]);
      initParamsArray[key] = value;
    });
  }
  let dictionary = validateDictionary(opts?.dictionary);
  handle.init(initParamsArray, opts?.pledgedSrcSize, writeState, processCallback, dictionary);
}

class Zstd extends ZlibBase {
  constructor(opts, mode) {
    let handle = new NativeZstd(mode), writeState = new Uint32Array(2);
    initZstd(handle, opts, mode, writeState);
    super(opts, mode, handle, zstdDefaultOpts);
    this._writeState = writeState;
  }
}
Zstd.prototype[kFlushBound] = FLUSH_BOUND[FLUSH_BOUND_IDX_ZSTD];

class ZstdCompress extends Zstd {
  constructor(opts) {
    super(opts, ZSTD_COMPRESS);
  }
}

class ZstdDecompress extends Zstd {
  constructor(opts) {
    super(opts, ZSTD_DECOMPRESS);
  }
}
ObjectDefineProperty(NativeZlib.prototype, "jsref", {
  __proto__: null,
  get() {
    return this[owner_symbol];
  },
  set(v) {
    return this[owner_symbol] = v;
  }
});
function materialize(name, value) {
  return ReflectDefineProperty(zlib, name, { __proto__: null, value }), value;
}
var zlib = {
  crc32,
  Deflate,
  Inflate,
  Gzip,
  Gunzip,
  DeflateRaw,
  InflateRaw,
  Unzip,
  BrotliCompress,
  BrotliDecompress,
  ZstdCompress,
  ZstdDecompress,
  deflate: createAsyncMethod(Deflate, "deflate"),
  deflateSync: createSyncMethod(Deflate, "deflateSync", NativeZlib, initZlib, DEFLATE),
  gzip: createAsyncMethod(Gzip, "gzip"),
  gzipSync: createSyncMethod(Gzip, "gzipSync", NativeZlib, initZlib, GZIP),
  deflateRaw: createAsyncMethod(DeflateRaw, "deflateRaw"),
  deflateRawSync: createSyncMethod(DeflateRaw, "deflateRawSync", NativeZlib, initDeflateRaw, DEFLATERAW),
  unzip: createAsyncMethod(Unzip, "unzip"),
  unzipSync: createSyncMethod(Unzip, "unzipSync", NativeZlib, initZlib, UNZIP),
  inflate: createAsyncMethod(Inflate, "inflate"),
  inflateSync: createSyncMethod(Inflate, "inflateSync", NativeZlib, initZlib, INFLATE),
  gunzip: createAsyncMethod(Gunzip, "gunzip"),
  gunzipSync: createSyncMethod(Gunzip, "gunzipSync", NativeZlib, initZlib, GUNZIP),
  inflateRaw: createAsyncMethod(InflateRaw, "inflateRaw"),
  inflateRawSync: createSyncMethod(InflateRaw, "inflateRawSync", NativeZlib, initZlib, INFLATERAW),
  brotliCompress: createAsyncMethod(BrotliCompress, "brotliCompress"),
  brotliCompressSync: createSyncMethod(BrotliCompress, "brotliCompressSync", NativeBrotli, initBrotli, BROTLI_ENCODE),
  brotliDecompress: createAsyncMethod(BrotliDecompress, "brotliDecompress"),
  brotliDecompressSync: createSyncMethod(BrotliDecompress, "brotliDecompressSync", NativeBrotli, initBrotli, BROTLI_DECODE),
  zstdCompress: createAsyncMethod(ZstdCompress, "zstdCompress", withPledgedSrcSize),
  zstdCompressSync: createSyncMethod(ZstdCompress, "zstdCompressSync", NativeZstd, initZstd, ZSTD_COMPRESS),
  zstdDecompress: createAsyncMethod(ZstdDecompress, "zstdDecompress"),
  zstdDecompressSync: createSyncMethod(ZstdDecompress, "zstdDecompressSync", NativeZstd, initZstd, ZSTD_DECOMPRESS),
  createDeflate: function(options) {
    return new Deflate(options);
  },
  createInflate: function(options) {
    return new Inflate(options);
  },
  createDeflateRaw: function(options) {
    return new DeflateRaw(options);
  },
  createInflateRaw: function(options) {
    return new InflateRaw(options);
  },
  createGzip: function(options) {
    return new Gzip(options);
  },
  createGunzip: function(options) {
    return new Gunzip(options);
  },
  createUnzip: function(options) {
    return new Unzip(options);
  },
  createBrotliCompress: function(options) {
    return new BrotliCompress(options);
  },
  createBrotliDecompress: function(options) {
    return new BrotliDecompress(options);
  },
  createZstdCompress: function(options) {
    return new ZstdCompress(options);
  },
  createZstdDecompress: function(options) {
    return new ZstdDecompress(options);
  },
  get ZipEntry() {
    return materialize("ZipEntry", require("internal/bun/zip").ZipEntry);
  },
  get ZipFile() {
    return materialize("ZipFile", require("internal/bun/zip").ZipFile);
  },
  get ZipBuffer() {
    return materialize("ZipBuffer", require("internal/bun/zip").ZipBuffer);
  },
  createZipArchive: function(entries, options) {
    return require("internal/bun/zip").createZipArchive(entries, options);
  },
  createZipArchiveSync: function(entries, options) {
    return require("internal/bun/zip").createZipArchiveSync(entries, options);
  },
  zipFiles: function(files, options) {
    return require("internal/bun/zip").zipFiles(files, options);
  },
  getMaxZipContentSize: function() {
    return require("internal/bun/zip").getMaxZipContentSize();
  },
  setMaxZipContentSize: function(size) {
    return require("internal/bun/zip").setMaxZipContentSize(size);
  }
};
ObjectDefineProperties(zlib, {
  constants: {
    enumerable: !0,
    value: ObjectFreeze(constants)
  },
  codes: {
    enumerable: !0,
    value: ObjectFreeze(codes)
  }
});
{
  let { Z_OK, Z_STREAM_END, Z_NEED_DICT, Z_ERRNO, Z_STREAM_ERROR, Z_DATA_ERROR, Z_MEM_ERROR, Z_BUF_ERROR, Z_VERSION_ERROR, Z_NO_COMPRESSION, Z_BEST_SPEED, Z_BEST_COMPRESSION, Z_DEFAULT_COMPRESSION, Z_FILTERED, Z_HUFFMAN_ONLY, Z_RLE, ZLIB_VERNUM, Z_MAX_CHUNK, Z_DEFAULT_LEVEL } = constants;
  ObjectDefineProperty(zlib, "Z_NO_FLUSH", { value: Z_NO_FLUSH }), ObjectDefineProperty(zlib, "Z_PARTIAL_FLUSH", { value: Z_PARTIAL_FLUSH }), ObjectDefineProperty(zlib, "Z_SYNC_FLUSH", { value: Z_SYNC_FLUSH }), ObjectDefineProperty(zlib, "Z_FULL_FLUSH", { value: Z_FULL_FLUSH }), ObjectDefineProperty(zlib, "Z_FINISH", { value: Z_FINISH }), ObjectDefineProperty(zlib, "Z_BLOCK", { value: Z_BLOCK }), ObjectDefineProperty(zlib, "Z_OK", { value: Z_OK }), ObjectDefineProperty(zlib, "Z_STREAM_END", { value: Z_STREAM_END }), ObjectDefineProperty(zlib, "Z_NEED_DICT", { value: Z_NEED_DICT }), ObjectDefineProperty(zlib, "Z_ERRNO", { value: Z_ERRNO }), ObjectDefineProperty(zlib, "Z_STREAM_ERROR", { value: Z_STREAM_ERROR }), ObjectDefineProperty(zlib, "Z_DATA_ERROR", { value: Z_DATA_ERROR }), ObjectDefineProperty(zlib, "Z_MEM_ERROR", { value: Z_MEM_ERROR }), ObjectDefineProperty(zlib, "Z_BUF_ERROR", { value: Z_BUF_ERROR }), ObjectDefineProperty(zlib, "Z_VERSION_ERROR", { value: Z_VERSION_ERROR }), ObjectDefineProperty(zlib, "Z_NO_COMPRESSION", { value: Z_NO_COMPRESSION }), ObjectDefineProperty(zlib, "Z_BEST_SPEED", { value: Z_BEST_SPEED }), ObjectDefineProperty(zlib, "Z_BEST_COMPRESSION", { value: Z_BEST_COMPRESSION }), ObjectDefineProperty(zlib, "Z_DEFAULT_COMPRESSION", { value: Z_DEFAULT_COMPRESSION }), ObjectDefineProperty(zlib, "Z_FILTERED", { value: Z_FILTERED }), ObjectDefineProperty(zlib, "Z_HUFFMAN_ONLY", { value: Z_HUFFMAN_ONLY }), ObjectDefineProperty(zlib, "Z_RLE", { value: Z_RLE }), ObjectDefineProperty(zlib, "Z_FIXED", { value: Z_FIXED }), ObjectDefineProperty(zlib, "Z_DEFAULT_STRATEGY", { value: Z_DEFAULT_STRATEGY }), ObjectDefineProperty(zlib, "ZLIB_VERNUM", { value: ZLIB_VERNUM }), ObjectDefineProperty(zlib, "DEFLATE", { value: DEFLATE }), ObjectDefineProperty(zlib, "INFLATE", { value: INFLATE }), ObjectDefineProperty(zlib, "GZIP", { value: GZIP }), ObjectDefineProperty(zlib, "GUNZIP", { value: GUNZIP }), ObjectDefineProperty(zlib, "DEFLATERAW", { value: DEFLATERAW }), ObjectDefineProperty(zlib, "INFLATERAW", { value: INFLATERAW }), ObjectDefineProperty(zlib, "UNZIP", { value: UNZIP }), ObjectDefineProperty(zlib, "Z_MIN_WINDOWBITS", { value: Z_MIN_WINDOWBITS }), ObjectDefineProperty(zlib, "Z_MAX_WINDOWBITS", { value: Z_MAX_WINDOWBITS }), ObjectDefineProperty(zlib, "Z_DEFAULT_WINDOWBITS", { value: Z_DEFAULT_WINDOWBITS }), ObjectDefineProperty(zlib, "Z_MIN_CHUNK", { value: Z_MIN_CHUNK }), ObjectDefineProperty(zlib, "Z_MAX_CHUNK", { value: Z_MAX_CHUNK }), ObjectDefineProperty(zlib, "Z_DEFAULT_CHUNK", { value: Z_DEFAULT_CHUNK }), ObjectDefineProperty(zlib, "Z_MIN_MEMLEVEL", { value: Z_MIN_MEMLEVEL }), ObjectDefineProperty(zlib, "Z_MAX_MEMLEVEL", { value: Z_MAX_MEMLEVEL }), ObjectDefineProperty(zlib, "Z_DEFAULT_MEMLEVEL", { value: Z_DEFAULT_MEMLEVEL }), ObjectDefineProperty(zlib, "Z_MIN_LEVEL", { value: Z_MIN_LEVEL }), ObjectDefineProperty(zlib, "Z_MAX_LEVEL", { value: Z_MAX_LEVEL }), ObjectDefineProperty(zlib, "Z_DEFAULT_LEVEL", { value: Z_DEFAULT_LEVEL });
}
var in_default = zlib;
module.exports = in_default;
