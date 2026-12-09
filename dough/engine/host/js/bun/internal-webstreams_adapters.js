// From Bun's src/js/internal/webstreams_adapters by tools/port-node.ts
"use strict";
const { $ERR_INVALID_ARG_TYPE, $ERR_INVALID_ARG_VALUE, $ERR_INVALID_STATE_TypeError, $ERR_STREAM_PREMATURE_CLOSE, $OwnPromise, $inheritsReadableStream, $inheritsWritableStream, $makeAbortError, $natives, $processBindingConstants } = require("internal/node-natives");
var {
  SafePromiseAllReturnVoid,
  SafeSet,
  TypedArrayPrototypeGetBuffer,
  TypedArrayPrototypeGetByteOffset,
  TypedArrayPrototypeGetByteLength
} = require("internal/bun/primordials"), Writable = require("internal/bun/streams/writable"), Readable = require("internal/bun/streams/readable"), Duplex = require("internal/bun/streams/duplex"), { destroyer } = require("internal/bun/streams/destroy"), { addAbortSignal } = require("internal/bun/streams/add-abort-signal"), { isDestroyed, isReadable, isWritable, isWritableEnded } = require("internal/bun/streams/utils"), { kEmptyObject } = require("internal/bun/shared"), { validateBoolean, validateObject, validateOneOf } = require("internal/bun/validators"), { isAnyArrayBuffer } = require("util/types"), eos = require("internal/bun/streams/end-of-stream"), { kEosNodeSynchronousCallback } = eos, normalizeEncoding = $natives.normalizeEncoding, ArrayPrototypeFilter = Array.prototype.filter, ArrayPrototypeMap = Array.prototype.map, { entries: ObjectEntries, defineProperty: ObjectDefineProperty } = Object, StringPrototypeStartsWith = String.prototype.startsWith, PromiseWithResolvers = Promise.withResolvers.bind(Promise), PromiseResolve = $OwnPromise.resolve.bind($OwnPromise), PromisePrototypeThen = Promise.prototype.then, SafePromisePrototypeFinally = Promise.prototype.finally, constants_zlib = $processBindingConstants.zlib;

class ReadableFromWeb extends Readable {
  #reader;
  #closed;
  #stream;
  #responseBody;
  #lockedForGood;
  constructor(options, stream, reader) {
    let { objectMode, highWaterMark, encoding, signal, responseBody = !1 } = options;
    super({
      objectMode,
      highWaterMark,
      encoding
    });
    if (this.#reader = reader, this.#stream = reader ? void 0 : stream, this.#closed = !1, this.#responseBody = responseBody, this.#lockedForGood = reader !== void 0, signal)
      addAbortSignal(signal, this);
  }
  #takenByResponse(stream) {
    return this.#responseBody && stream.locked;
  }
  #handleDone(reader) {
    if (!this.#lockedForGood)
      reader.releaseLock();
    this.#reader = void 0, this.#closed = !0, this.push(null);
  }
  #handleError(reader, error) {
    if (reader) {
      if (this.#reader = void 0, !this.#lockedForGood)
        try {
          reader.releaseLock();
        } catch {}
    }
    this.#closed = !0, this.destroy(error);
  }
  _read() {
    if (this.#closed)
      return;
    var reader = this.#reader, stream = this.#stream;
    if (stream) {
      if (this.#takenByResponse(stream)) {
        this.#stream = void 0, this.#closed = !0, this.push(null);
        return;
      }
      reader = this.#reader = stream.getReader(), this.#stream = void 0;
    }
    PromisePrototypeThen.call(reader.read(), (chunk) => {
      if (this.#closed)
        return;
      if (chunk.done)
        this.#handleDone(reader);
      else
        this.push(chunk.value);
    }, (error) => this.#handleError(reader, error));
  }
  _destroy(error, callback) {
    if (!this.#closed) {
      this.#closed = !0;
      let done = () => callback(error);
      var reader = this.#reader;
      if (reader) {
        this.#reader = void 0, PromisePrototypeThen.call(reader.cancel(error), done, done);
        return;
      }
      var stream = this.#stream;
      if (stream) {
        if (this.#stream = void 0, !this.#takenByResponse(stream)) {
          PromisePrototypeThen.call(stream.cancel(error), done, done);
          return;
        }
      }
    }
    try {
      callback(error);
    } catch (error) {
      globalThis.reportError(error);
    }
  }
}
var encoder = /* @__PURE__ */ new TextEncoder, ZLIB_FAILURES = new SafeSet([
  ...ArrayPrototypeFilter.call(ArrayPrototypeMap.call(ObjectEntries(constants_zlib), ({ 0: code, 1: value }) => value < 0 ? code : null), Boolean),
  "Z_NEED_DICT"
]);
function handleKnownInternalErrors(cause) {
  let causeCode = cause?.code;
  switch (!0) {
    case causeCode === "ERR_STREAM_PREMATURE_CLOSE":
      return $makeAbortError(void 0, { cause });
    case ZLIB_FAILURES.has(causeCode):
    case (causeCode != null && StringPrototypeStartsWith.call(causeCode, "ERR__ERROR_")): {
      let error = TypeError("");
      return ObjectDefineProperty(error, "cause", {
        __proto__: null,
        configurable: !0,
        enumerable: !1,
        value: cause,
        writable: !0
      }), ObjectDefineProperty(error, "code", {
        __proto__: null,
        configurable: !0,
        enumerable: !0,
        value: causeCode,
        writable: !0
      }), error;
    }
    default:
      return cause;
  }
}
var noop = () => {};
function newWritableStreamFromStreamWritable(streamWritable) {
  if (!(streamWritable && typeof streamWritable?.write === "function" && typeof streamWritable?.on === "function"))
    throw $ERR_INVALID_ARG_TYPE("streamWritable", "stream.Writable", streamWritable);
  if (isDestroyed(streamWritable) || !isWritable(streamWritable)) {
    let writable = new WritableStream;
    return writable.close(), writable;
  }
  let highWaterMark = streamWritable.writableHighWaterMark, strategy = streamWritable.writableObjectMode ? new CountQueuingStrategy({ highWaterMark }) : {
    highWaterMark,
    size(chunk) {
      return chunk?.byteLength ?? chunk?.length ?? 1;
    }
  }, controller, backpressurePromise, closed;
  function onDrain() {
    if (backpressurePromise !== void 0)
      backpressurePromise.resolve();
  }
  let cleanup = eos(streamWritable, (error) => {
    if (error = handleKnownInternalErrors(error), cleanup(), streamWritable.on("error", () => {}), error != null) {
      if (backpressurePromise !== void 0)
        backpressurePromise.reject(error);
      if (closed !== void 0)
        closed.reject(error), closed = void 0;
      controller?.error(error), controller = void 0;
      return;
    }
    if (closed !== void 0) {
      closed.resolve(), closed = void 0;
      return;
    }
    controller?.error($makeAbortError()), controller = void 0;
  });
  return streamWritable.on("drain", onDrain), new WritableStream({
    start(c) {
      controller = c;
    },
    write(chunk) {
      if (!streamWritable.writableObjectMode && isAnyArrayBuffer(chunk))
        chunk = new Uint8Array(chunk);
      if (streamWritable.writableNeedDrain || !streamWritable.write(chunk)) {
        if (backpressurePromise = PromiseWithResolvers(), !streamWritable.writableNeedDrain)
          backpressurePromise.resolve();
        return SafePromisePrototypeFinally.call(backpressurePromise.promise, () => {
          backpressurePromise = void 0;
        });
      }
    },
    abort(reason) {
      destroyer(streamWritable, reason);
    },
    close() {
      if (closed === void 0 && !isWritableEnded(streamWritable))
        return closed = PromiseWithResolvers(), streamWritable.end(), closed.promise;
      return controller = void 0, PromiseResolve();
    }
  }, strategy);
}
function newStreamWritableFromWritableStream(writableStream, options = kEmptyObject) {
  if (!$inheritsWritableStream(writableStream))
    throw $ERR_INVALID_ARG_TYPE("writableStream", "WritableStream", writableStream);
  validateObject(options, "options");
  let { highWaterMark, decodeStrings = !0, objectMode = !1, signal } = options;
  validateBoolean(objectMode, "options.objectMode"), validateBoolean(decodeStrings, "options.decodeStrings");
  let writer = writableStream.getWriter(), closed = !1, writable = new Writable({
    highWaterMark,
    objectMode,
    decodeStrings,
    signal,
    writev(chunks, callback) {
      function done(error) {
        try {
          callback(error);
        } catch (error) {
          process.nextTick(() => destroyer(writable, error));
        }
      }
      PromisePrototypeThen.call(writer.ready, () => PromisePrototypeThen.call(SafePromiseAllReturnVoid(chunks, (data) => writer.write(data.chunk)), done, done), done);
    },
    write(chunk, encoding, callback) {
      if (typeof chunk === "string" && decodeStrings && !objectMode)
        if (normalizeEncoding(encoding) === "utf8")
          chunk = encoder.encode(chunk);
        else
          chunk = Buffer.from(chunk, encoding), chunk = new Uint8Array(TypedArrayPrototypeGetBuffer(chunk), TypedArrayPrototypeGetByteOffset(chunk), TypedArrayPrototypeGetByteLength(chunk));
      function done(error) {
        try {
          callback(error);
        } catch (error) {
          destroyer(writable, error);
        }
      }
      PromisePrototypeThen.call(writer.ready, () => PromisePrototypeThen.call(writer.write(chunk), done, done), done);
    },
    destroy(error, callback) {
      function done() {
        try {
          callback(error);
        } catch (error) {
          process.nextTick(() => {
            throw error;
          });
        }
      }
      if (!closed) {
        if (error != null)
          PromisePrototypeThen.call(writer.abort(error), done, done);
        else
          PromisePrototypeThen.call(writer.close(), done, done);
        return;
      }
      done();
    },
    final(callback) {
      function done(error) {
        try {
          callback(error);
        } catch (error) {
          process.nextTick(() => destroyer(writable, error));
        }
      }
      if (!closed)
        PromisePrototypeThen.call(writer.close(), done, done);
    }
  });
  return PromisePrototypeThen.call(writer.closed, () => {
    if (closed = !0, !isWritableEnded(writable))
      destroyer(writable, $ERR_STREAM_PREMATURE_CLOSE());
  }, (error) => {
    closed = !0, destroyer(writable, error);
  }), writable;
}
var kErrorSentinelAttached = Symbol("kErrorSentinelAttached");
function newReadableStreamFromStreamReadable(streamReadable, options = kEmptyObject) {
  if (typeof streamReadable?._readableState !== "object")
    throw $ERR_INVALID_ARG_TYPE("streamReadable", "stream.Readable", streamReadable);
  validateObject(options, "options");
  let optionsType = options.type;
  if (optionsType !== void 0)
    validateOneOf(optionsType, "options.type", ["bytes", void 0]);
  let isBYOB = optionsType === "bytes", controller, wasCanceled = !1, strategy, underlyingSource = {
    __proto__: null,
    type: isBYOB ? "bytes" : void 0,
    start(c) {
      controller = c;
    },
    cancel(reason) {
      wasCanceled = !0, destroyer(streamReadable, reason);
    }
  }, readable = isReadable(streamReadable), objectMode = streamReadable.readableObjectMode;
  if (readable) {
    underlyingSource.pull = function pull() {
      streamReadable.resume();
    };
    let highWaterMark = streamReadable.readableHighWaterMark;
    strategy = isBYOB ? { highWaterMark } : options.strategy ?? new (objectMode ? CountQueuingStrategy : ByteLengthQueuingStrategy)({ highWaterMark });
  }
  let readableStream = new ReadableStream(underlyingSource, strategy), cleanup = noop;
  if (cleanup = eos(streamReadable, {
    __proto__: null,
    writable: !1,
    [kEosNodeSynchronousCallback]: !0
  }, (error) => {
    if (error = handleKnownInternalErrors(error), cleanup(), !(kErrorSentinelAttached in streamReadable))
      streamReadable.on("error", noop), streamReadable[kErrorSentinelAttached] = !0;
    if (wasCanceled)
      return;
    if (wasCanceled = !0, error)
      return controller.error(error);
    if (controller.close(), isBYOB)
      controller.byobRequest?.respond(0);
  }), wasCanceled)
    cleanup();
  else if (readable)
    streamReadable.pause(), streamReadable.on("data", function onData(chunk) {
      if (wasCanceled)
        return;
      if (Buffer.isBuffer(chunk) && !objectMode)
        chunk = new Uint8Array(chunk);
      if (controller.enqueue(chunk), controller.desiredSize <= 0)
        streamReadable.pause();
    });
  return readableStream;
}
function newStreamReadableFromReadableStream(readableStream, options = kEmptyObject) {
  if (!$inheritsReadableStream(readableStream))
    throw $ERR_INVALID_ARG_TYPE("readableStream", "ReadableStream", readableStream);
  validateObject(options, "options");
  let { highWaterMark, encoding, objectMode = !1, signal } = options;
  if (encoding !== void 0 && !Buffer.isEncoding(encoding))
    throw $ERR_INVALID_ARG_VALUE("options.encoding", encoding);
  if (validateBoolean(objectMode, "options.objectMode"), readableStream.locked)
    throw $ERR_INVALID_STATE_TypeError("ReadableStream is locked");
  let nativeReadable = require("internal/bun/streams/native-readable").tryConstructNativeReadable(readableStream, { highWaterMark, encoding, objectMode }, signal);
  if (nativeReadable)
    return nativeReadable;
  let reader = binding.streams().internals.isNative(readableStream) ? readableStream.getReader() : void 0;
  try {
    return new ReadableFromWeb({ highWaterMark, encoding, objectMode, signal }, readableStream, reader);
  } catch (error) {
    throw reader?.cancel(error), error;
  }
}
var dep0201Warned = !1;
function emitDEP0201() {
  if (dep0201Warned)
    return;
  dep0201Warned = !0, process.emitWarning("Passing 'options.type' to Duplex.toWeb() is deprecated. To specify the ReadableStream type, use 'options.readableType'.", "DeprecationWarning", "DEP0201");
}
function newReadableWritablePairFromDuplex(duplex, options = kEmptyObject) {
  if (typeof duplex?._writableState !== "object" || typeof duplex?._readableState !== "object")
    throw $ERR_INVALID_ARG_TYPE("duplex", "stream.Duplex", duplex);
  validateObject(options, "options");
  let readableOptions = {
    __proto__: null,
    type: options.readableType
  }, optionsType;
  if (options.readableType == null && (optionsType = options.type) != null)
    emitDEP0201(), readableOptions.type = optionsType;
  if (isDestroyed(duplex)) {
    let writable = new WritableStream, readable = new ReadableStream({ type: readableOptions.type });
    return writable.close(), readable.cancel(), { readable, writable };
  }
  let writable = isWritable(duplex) ? newWritableStreamFromStreamWritable(duplex) : new WritableStream;
  if (!isWritable(duplex))
    writable.close();
  let readable = isReadable(duplex) ? newReadableStreamFromStreamReadable(duplex, readableOptions) : new ReadableStream({ type: readableOptions.type });
  if (!isReadable(duplex))
    readable.cancel();
  return { writable, readable };
}
function newStreamDuplexFromReadableWritablePair(pair = kEmptyObject, options = kEmptyObject) {
  validateObject(pair, "pair");
  let { readable: readableStream, writable: writableStream } = pair;
  if (!$inheritsReadableStream(readableStream))
    throw $ERR_INVALID_ARG_TYPE("pair.readable", "ReadableStream", readableStream);
  if (!$inheritsWritableStream(writableStream))
    throw $ERR_INVALID_ARG_TYPE("pair.writable", "WritableStream", writableStream);
  validateObject(options, "options");
  let { allowHalfOpen = !1, objectMode = !1, encoding, decodeStrings = !0, highWaterMark, signal } = options;
  if (validateBoolean(objectMode, "options.objectMode"), encoding !== void 0 && !Buffer.isEncoding(encoding))
    throw $ERR_INVALID_ARG_VALUE(encoding, "options.encoding");
  let writer = writableStream.getWriter(), reader = readableStream.getReader(), writableClosed = !1, readableClosed = !1, duplex = new Duplex({
    allowHalfOpen,
    highWaterMark,
    objectMode,
    encoding,
    decodeStrings,
    signal,
    writev(chunks, callback) {
      function done(error) {
        try {
          callback(error);
        } catch (error) {
          process.nextTick(() => destroyer(duplex, error));
        }
      }
      PromisePrototypeThen.call(writer.ready, () => PromisePrototypeThen.call(SafePromiseAllReturnVoid(chunks, (data) => writer.write(data.chunk)), done, done), done);
    },
    write(chunk, encoding, callback) {
      if (typeof chunk === "string" && decodeStrings && !objectMode)
        if (normalizeEncoding(encoding) === "utf8")
          chunk = encoder.encode(chunk);
        else
          chunk = Buffer.from(chunk, encoding), chunk = new Uint8Array(TypedArrayPrototypeGetBuffer(chunk), TypedArrayPrototypeGetByteOffset(chunk), TypedArrayPrototypeGetByteLength(chunk));
      function done(error) {
        try {
          callback(error);
        } catch (error) {
          destroyer(duplex, error);
        }
      }
      PromisePrototypeThen.call(writer.ready, () => PromisePrototypeThen.call(writer.write(chunk), done, done), done);
    },
    final(callback) {
      function done(error) {
        try {
          callback(error);
        } catch (error) {
          process.nextTick(() => destroyer(duplex, error));
        }
      }
      if (!writableClosed)
        PromisePrototypeThen.call(writer.close(), done, done);
    },
    read() {
      PromisePrototypeThen.call(reader.read(), (chunk) => {
        if (chunk.done)
          duplex.push(null);
        else
          duplex.push(chunk.value);
      }, (error) => destroyer(duplex, error));
    },
    destroy(error, callback) {
      function done() {
        try {
          callback(error);
        } catch (error) {
          process.nextTick(() => {
            throw error;
          });
        }
      }
      async function closeWriter() {
        if (!writableClosed)
          await writer.abort(error);
      }
      async function closeReader() {
        if (!readableClosed)
          await reader.cancel(error);
      }
      if (!writableClosed || !readableClosed) {
        PromisePrototypeThen.call(SafePromiseAllReturnVoid([closeWriter(), closeReader()]), done, done);
        return;
      }
      done();
    }
  });
  return PromisePrototypeThen.call(writer.closed, () => {
    if (writableClosed = !0, !isWritableEnded(duplex))
      destroyer(duplex, $ERR_STREAM_PREMATURE_CLOSE());
  }, (error) => {
    writableClosed = !0, readableClosed = !0, destroyer(duplex, error);
  }), PromisePrototypeThen.call(reader.closed, () => {
    readableClosed = !0;
  }, (error) => {
    writableClosed = !0, readableClosed = !0, destroyer(duplex, error);
  }), duplex;
}
var in_default = {
  newWritableStreamFromStreamWritable,
  newReadableStreamFromStreamReadable,
  newStreamWritableFromWritableStream,
  newStreamReadableFromReadableStream,
  newReadableWritablePairFromDuplex,
  newStreamDuplexFromReadableWritablePair,
  _ReadableFromWeb: ReadableFromWeb
};
module.exports = in_default;
