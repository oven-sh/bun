/** What a native function can take for the bytes of a view or a buffer, or undefined. Those of the engine are copied. */
function $readableBytes(x) {
  if ($prelude.tellsItsLength(x)) return x;
  if (typeof x !== "object" || x === null) return;
  if ($prelude.isTypedArray(x) && x instanceof Uint8Array) return $prelude.plainViewOf(x);
  const isView = ArrayBuffer.isView(x);
  if (!isView && !require("node:util/types").isAnyArrayBuffer(x)) return;
  const bytes = isView ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
  if (!$prelude.isHost(bytes)) return bytes;
  // Only the engine has room for it.
  if (bytes.length > 2 ** 29) return;
  const copy = Buffer.allocUnsafe(bytes.length);
  return (copy.set(bytes), copy);
}
/** The same for one that reads them twice. Those that another thread could change meanwhile are copied too. */
function $steadyBytes(x) {
  const bytes = $readableBytes(x);
  const isShared = bytes && $prelude.engineLeads() && require("node:util/types").isSharedArrayBuffer(bytes.buffer);
  return isShared ? new Uint8Array(bytes) : bytes;
}
/** A Uint8Array of the engine's, if it is a view or a buffer that is too large for that. */
function $hugeBytes(x) {
  if (!$prelude.isHost(x)) return;
  const isView = x instanceof Object.getPrototypeOf(Uint8Array) || x instanceof DataView;
  if (
    (isView || require("node:util/types").isAnyArrayBuffer(x)) &&
    (isView ? x.buffer : x).byteLength &&
    x.byteLength > 2 ** 29
  )
    return isView ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
}
/** Whether its bytes would be. */
function $isHugeText(text, encoding) {
  return text.length > 2 ** 27 && Buffer.byteLength(text, encoding) > 2 ** 29;
}
/** While a FileSink may have kept something for the end of the turn: writes what is for a file. */
var $flushFileSinks;
