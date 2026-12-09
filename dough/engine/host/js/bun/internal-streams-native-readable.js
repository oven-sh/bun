// From Bun's src/js/internal/streams/native-readable by tools/port-node.ts
"use strict";
const { $debug, $isPromise, $isTypedArrayView, $min, $natives, $private } = require("internal/node-natives");
var Readable = require("internal/bun/streams/readable"), transferToNativeReadable = $natives.jsFunctionTransferToNativeReadableStream, { addAbortSignal } = require("internal/bun/streams/add-abort-signal"), { errorOrDestroy } = require("internal/bun/streams/destroy"), kRefCount = Symbol("refCount"), kCloseState = Symbol("closeState"), kConstructed = Symbol("constructed"), kHighWaterMark = Symbol("highWaterMark"), kPendingRead = Symbol("pendingRead"), kHasResized = Symbol("hasResized"), kRemainingChunk = Symbol("remainingChunk");
var dynamicallyAdjustChunkSize = (_) => (_ = process.env.BUN_DISABLE_DYNAMIC_CHUNK_SIZE !== "1", dynamicallyAdjustChunkSize = () => _), debugId = 0;
function constructNativeReadable(readableStream, options) {
  return fromNativeHandle(transferToNativeReadable(readableStream), options, void 0);
}
function tryConstructNativeReadable(readableStream, options, signal) {
  let bunNativePtr = transferToNativeReadable(readableStream);
  if (bunNativePtr === void 0)
    return;
  try {
    return fromNativeHandle(bunNativePtr, options, signal);
  } catch (error) {
    throw bunNativePtr.cancel(error), error;
  }
}
function fromNativeHandle(bunNativePtr, options, signal) {
  let stream = new Readable(options);
  if (stream._read = read, stream._destroy = destroy, $debug)
    stream.debugId = ++debugId;
  stream[$private.bunNativePtr] = bunNativePtr, stream[kRefCount] = 0, stream[kConstructed] = !1, stream[kPendingRead] = !1, stream[kHasResized] = !dynamicallyAdjustChunkSize(), stream[kCloseState] = [!1];
  let highWaterMark = options.highWaterMark;
  if (stream[kHighWaterMark] = typeof highWaterMark === "number" ? highWaterMark : 262144, stream.ref = ref, stream.unref = unref, signal)
    addAbortSignal(signal, stream);
  return stream;
}
function getRemainingChunk(stream, maxToRead) {
  maxToRead ??= stream[kHighWaterMark];
  var chunk = stream[kRemainingChunk];
  if ((chunk?.byteLength ?? 0) < 512) {
    var size = maxToRead > 512 ? maxToRead : 512;
    stream[kRemainingChunk] = chunk = Buffer.alloc(size);
  }
  return chunk;
}
function read(maxToRead) {
  var ptr = this[$private.bunNativePtr];
  if (ptr)
    ptr.setFlowing?.(!0);
  if (this[kPendingRead])
    return;
  if (!ptr) {
    this.push(null);
    return;
  }
  if (!this[kConstructed]) {
    let result = ptr.start(this[kHighWaterMark]);
    if (typeof result === "number" && result > 1)
      this[kHasResized] = !0, this[kHighWaterMark] = Math.min(this[kHighWaterMark], result);
    if ($isTypedArrayView(result) && result.byteLength > 0)
      pushAndCheck(this, result);
    let drainResult = ptr.drain();
    if (this[kConstructed] = !0, (drainResult?.byteLength ?? 0) > 0)
      pushAndCheck(this, drainResult);
  }
  let chunk = getRemainingChunk(this, maxToRead);
  var result = ptr.pull(chunk, this[kCloseState]);
  if ($isPromise(result))
    return this[kPendingRead] = !0, result.then((result) => {
      this[kPendingRead] = !1, this[kRemainingChunk] = handleResult(this, result, chunk, this[kCloseState][0]);
    }, (reason) => {
      errorOrDestroy(this, reason);
    });
  else
    this[kRemainingChunk] = handleResult(this, result, chunk, this[kCloseState][0]);
}
function handleResult(stream, result, chunk, isClosed) {
  if (typeof result === "number") {
    if (result >= stream[kHighWaterMark] && !stream[kHasResized] && !isClosed)
      adjustHighWaterMark(stream);
    return handleNumberResult(stream, result, chunk, isClosed);
  } else if (typeof result === "boolean")
    return process.nextTick(pushEof, stream), (chunk?.byteLength ?? 0) > 0 ? chunk : void 0;
  else if ($isTypedArrayView(result)) {
    if (result.byteLength >= stream[kHighWaterMark] && !stream[kHasResized] && !isClosed)
      adjustHighWaterMark(stream);
    return handleArrayBufferViewResult(stream, result, chunk, isClosed);
  }
}
function pushEof(stream) {
  if (!stream.destroyed)
    stream.push(null);
}
function pushAndCheck(stream, chunk) {
  if (!stream.push(chunk)) {
    let ptr = stream[$private.bunNativePtr];
    if (ptr)
      ptr.setFlowing?.(!1);
  }
}
function handleNumberResult(stream, result, chunk, isClosed) {
  if (result > 0) {
    let slice = chunk.subarray(0, result);
    if (chunk = slice.byteLength < chunk.byteLength ? chunk.subarray(result) : void 0, slice.byteLength > 0)
      pushAndCheck(stream, slice);
  }
  if (isClosed)
    process.nextTick(pushEof, stream);
  return chunk;
}
function handleArrayBufferViewResult(stream, result, chunk, isClosed) {
  if (result.byteLength > 0)
    pushAndCheck(stream, result);
  if (isClosed)
    process.nextTick(pushEof, stream);
  return chunk;
}
function adjustHighWaterMark(stream) {
  stream[kHighWaterMark] = $min(stream[kHighWaterMark] * 2, 2097152), stream[kHasResized] = !0;
}
function destroy(error, cb) {
  let ptr = this[$private.bunNativePtr];
  if (ptr)
    ptr.cancel(error);
  if (dropReadAhead(this), cb)
    process.nextTick(cb, error);
}
function dropReadAhead(stream) {
  let state = stream._readableState;
  if (!state.flowing)
    return;
  if (state.ended)
    return;
  if (state.sync)
    return;
  state.buffer.length = 0, state.bufferIndex = 0, state.length = 0;
}
function ref() {
  let ptr = this[$private.bunNativePtr];
  if (ptr === void 0)
    return;
  if (this[kRefCount]++ === 0)
    ptr.updateRef(!0);
}
function unref() {
  let ptr = this[$private.bunNativePtr];
  if (ptr === void 0)
    return;
  if (this[kRefCount]-- === 1)
    ptr.updateRef(!1);
}
var in_default = { constructNativeReadable, tryConstructNativeReadable };
module.exports = in_default;
