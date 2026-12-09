// From Bun's src/js/internal/stream by tools/port-node.ts
"use strict";
const { $ERR_ILLEGAL_CONSTRUCTOR } = require("internal/node-natives");
var { keys: ObjectKeys, defineProperty: ObjectDefineProperty } = Object, customPromisify = Symbol.for("nodejs.util.promisify.custom"), { streamReturningOperators, promiseReturningOperators } = require("internal/bun/streams/operators"), compose = require("internal/bun/streams/compose"), { setDefaultHighWaterMark, getDefaultHighWaterMark } = require("internal/bun/streams/state"), { pipeline } = require("internal/bun/streams/pipeline"), { destroyer } = require("internal/bun/streams/destroy"), eos = require("internal/bun/streams/end-of-stream"), utils = require("internal/bun/streams/utils"), { isArrayBufferView, isUint8Array } = require("util/types"), Stream = require("internal/bun/streams/legacy").Stream;
Stream.isDestroyed = utils.isDestroyed;
Stream.isDisturbed = utils.isDisturbed;
Stream.isErrored = utils.isErrored;
Stream.isReadable = utils.isReadable;
Stream.isWritable = utils.isWritable;
Stream.Readable = require("internal/bun/streams/readable");
binding.whenAskedFor(() => {
  let streamKeys = ObjectKeys(streamReturningOperators);
  for (let i = 0;i < streamKeys.length; i++) {
    let fn = function(...args) {
      if (new.target)
        throw $ERR_ILLEGAL_CONSTRUCTOR();
      return Stream.Readable.from(op.apply(this, args));
    }, key = streamKeys[i], op = streamReturningOperators[key];
    ObjectDefineProperty(fn, "name", { __proto__: null, value: op.name }), ObjectDefineProperty(fn, "length", { __proto__: null, value: op.length }), ObjectDefineProperty(Stream.Readable.prototype, key, {
      __proto__: null,
      value: fn,
      enumerable: !1,
      configurable: !0,
      writable: !0
    });
  }
  let promiseKeys = ObjectKeys(promiseReturningOperators);
  for (let i = 0;i < promiseKeys.length; i++) {
    let fn = function(...args) {
      if (new.target)
        throw $ERR_ILLEGAL_CONSTRUCTOR();
      return Promise.resolve().then(() => op.apply(this, args));
    }, key = promiseKeys[i], op = promiseReturningOperators[key];
    ObjectDefineProperty(fn, "name", { __proto__: null, value: op.name }), ObjectDefineProperty(fn, "length", { __proto__: null, value: op.length }), ObjectDefineProperty(Stream.Readable.prototype, key, {
      __proto__: null,
      value: fn,
      enumerable: !1,
      configurable: !0,
      writable: !0
    });
  }
});
Stream.Writable = require("internal/bun/streams/writable");
Stream.Duplex = require("internal/bun/streams/duplex");
Stream.Transform = require("internal/bun/streams/transform");
Stream.PassThrough = require("internal/bun/streams/passthrough");
Stream.duplexPair = require("internal/bun/streams/duplexpair");
Stream.pipeline = pipeline;
var { addAbortSignal } = require("internal/bun/streams/add-abort-signal");
Stream.addAbortSignal = addAbortSignal;
Stream.finished = eos;
Stream.destroy = destroyer;
Stream.compose = compose;
Stream.setDefaultHighWaterMark = setDefaultHighWaterMark;
Stream.getDefaultHighWaterMark = getDefaultHighWaterMark;
ObjectDefineProperty(Stream, "promises", {
  __proto__: null,
  configurable: !0,
  enumerable: !0,
  get() {
    return require("internal/bun/stream.promises");
  }
});
ObjectDefineProperty(pipeline, customPromisify, {
  __proto__: null,
  enumerable: !0,
  get() {
    return require("internal/bun/stream.promises").pipeline;
  }
});
ObjectDefineProperty(eos, customPromisify, {
  __proto__: null,
  enumerable: !0,
  get() {
    return require("internal/bun/stream.promises").finished;
  }
});
Stream.Stream = Stream;
Stream._isArrayBufferView = isArrayBufferView;
Stream._isUint8Array = isUint8Array;
Stream._uint8ArrayToBuffer = function _uint8ArrayToBuffer(chunk) {
  return new Buffer(chunk.buffer, chunk.byteOffset, chunk.byteLength);
};
var in_default = Stream;
module.exports = in_default;
