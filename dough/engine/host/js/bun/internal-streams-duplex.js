// From Bun's src/js/internal/streams/duplex by tools/port-node.ts
"use strict";
const { $toClass } = require("internal/node-natives");
var Stream = require("internal/bun/streams/legacy").Stream, Readable = require("internal/bun/streams/readable"), Writable = require("internal/bun/streams/writable"), { addAbortSignal } = require("internal/bun/streams/add-abort-signal"), destroyImpl = require("internal/bun/streams/destroy"), { kOnConstructed } = require("internal/bun/streams/utils"), { keys: ObjectKeys, defineProperties: ObjectDefineProperties, getOwnPropertyDescriptor: ObjectGetOwnPropertyDescriptor } = Object;
function Duplex(options) {
  if (!(this instanceof Duplex))
    return new Duplex(options);
  if (this._events ??= {
    close: void 0,
    error: void 0,
    prefinish: void 0,
    finish: void 0,
    drain: void 0,
    data: void 0,
    end: void 0,
    readable: void 0
  }, this._readableState = new Readable.ReadableState(options, this, !0), this._writableState = new Writable.WritableState(options, this, !0), options) {
    if (this.allowHalfOpen = options.allowHalfOpen !== !1, options.readable === !1)
      this._readableState.readable = !1, this._readableState.ended = !0, this._readableState.endEmitted = !0;
    if (options.writable === !1)
      this._writableState.writable = !1, this._writableState.ending = !0, this._writableState.ended = !0, this._writableState.finished = !0;
    let { read, write, writev, destroy, final, construct, signal } = options;
    if (typeof read === "function")
      this._read = read;
    if (typeof write === "function")
      this._write = write;
    if (typeof writev === "function")
      this._writev = writev;
    if (typeof destroy === "function")
      this._destroy = destroy;
    if (typeof final === "function")
      this._final = final;
    if (typeof construct === "function")
      this._construct = construct;
    if (signal)
      addAbortSignal(signal, this);
  } else
    this.allowHalfOpen = !0;
  if (Stream.call(this, options), this._construct != null)
    destroyImpl.construct(this, () => {
      this._readableState[kOnConstructed](this), this._writableState[kOnConstructed](this);
    });
}
$toClass(Duplex, "Duplex", Readable);
Duplex.prototype.destroy = Writable.prototype.destroy;
{
  let keys = ObjectKeys(Writable.prototype);
  for (let i = 0;i < keys.length; i++) {
    let method = keys[i];
    Duplex.prototype[method] ||= Writable.prototype[method];
  }
}
ObjectDefineProperties(Duplex.prototype, {
  writable: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writable") },
  writableHighWaterMark: {
    __proto__: null,
    ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableHighWaterMark")
  },
  writableObjectMode: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableObjectMode") },
  writableBuffer: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableBuffer") },
  writableLength: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableLength") },
  writableFinished: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableFinished") },
  writableCorked: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableCorked") },
  writableEnded: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableEnded") },
  writableNeedDrain: { __proto__: null, ...ObjectGetOwnPropertyDescriptor(Writable.prototype, "writableNeedDrain") },
  destroyed: {
    __proto__: null,
    get() {
      if (this._readableState === void 0 || this._writableState === void 0)
        return !1;
      return this._readableState.destroyed && this._writableState.destroyed;
    },
    set(value) {
      let readableState = this._readableState, writableState;
      if (readableState && (writableState = this._writableState))
        readableState.destroyed = value, writableState.destroyed = value;
    }
  }
});
var webStreamsAdapters;
function lazyWebStreams() {
  if (webStreamsAdapters === void 0)
    webStreamsAdapters = require("internal/bun/webstreams_adapters");
  return webStreamsAdapters;
}
Duplex.fromWeb = function(pair, options) {
  return lazyWebStreams().newStreamDuplexFromReadableWritablePair(pair, options);
};
Duplex.toWeb = function(duplex, options) {
  return lazyWebStreams().newReadableWritablePairFromDuplex(duplex, options);
};
var duplexify;
Duplex.from = function(body) {
  return duplexify ??= require("internal/bun/streams/duplexify"), duplexify(body, "body");
};
var in_default = Duplex;
module.exports = in_default;
