// From Bun's src/js/internal/streams/legacy by tools/port-node.ts
"use strict";
const { $toClass } = require("internal/node-natives");
var EE = require("events"), { isArrayBufferView, isUint8Array } = require("util/types"), ReflectOwnKeys = Reflect.ownKeys, ArrayIsArray = Array.isArray;
function Stream(opts) {
  EE.call(this, opts);
}
$toClass(Stream, "Stream", EE);
Stream.prototype.pipe = function(dest, options) {
  let source = this;
  function ondata(chunk) {
    if (dest.writable && dest.write(chunk) === !1 && source.pause)
      source.pause();
  }
  source.on("data", ondata);
  function ondrain() {
    if (source.readable && source.resume)
      source.resume();
  }
  if (dest.on("drain", ondrain), !dest._isStdio && (!options || options.end !== !1))
    source.on("end", onend), source.on("close", onclose);
  let didOnEnd = !1;
  function onend() {
    if (didOnEnd)
      return;
    didOnEnd = !0, dest.end();
  }
  function onclose() {
    if (didOnEnd)
      return;
    if (didOnEnd = !0, typeof dest.destroy === "function")
      dest.destroy();
  }
  function onerror(er) {
    if (cleanup(), this.listenerCount?.("error") === 0)
      this.emit("error", er);
  }
  prependListener(source, "error", onerror), prependListener(dest, "error", onerror);
  function cleanup() {
    source.removeListener("data", ondata), dest.removeListener("drain", ondrain), source.removeListener("end", onend), source.removeListener("close", onclose), source.removeListener("error", onerror), dest.removeListener("error", onerror), source.removeListener("end", cleanup), source.removeListener("close", cleanup), dest.removeListener("close", cleanup);
  }
  return source.on("end", cleanup), source.on("close", cleanup), dest.on("close", cleanup), dest.emit("pipe", source), dest;
};
Stream.prototype.eventNames = function eventNames() {
  let names = [];
  for (let key of ReflectOwnKeys(this._events))
    if (typeof this._events[key] === "function" || ArrayIsArray(this._events[key]) && this._events[key].length > 0)
      names.push(key);
  return names;
};
function prependListener(emitter, event, fn) {
  if (typeof emitter.prependListener === "function")
    return emitter.prependListener(event, fn);
  let events, existing;
  if (!(events = emitter._events) || !(existing = events[event]))
    emitter.on(event, fn);
  else if (ArrayIsArray(existing))
    events[event] = [fn, ...existing];
  else
    events[event] = [fn, existing];
}
Stream._isArrayBufferView = isArrayBufferView;
Stream._isUint8Array = isUint8Array;
Stream._uint8ArrayToBuffer = function _uint8ArrayToBuffer(chunk) {
  return new Buffer(chunk.buffer, chunk.byteOffset, chunk.byteLength);
};
var in_default = { Stream, prependListener };
module.exports = in_default;
