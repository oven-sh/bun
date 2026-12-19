/** What a native function can take for the bytes of a view or a buffer, or undefined. Those of the engine are copied. */
function $readableBytes(x) {
  if (typeof x !== "object" || x === null) return;
  if (!$prelude.isHost(x) && x instanceof Uint8Array && ArrayBuffer.isView(x)) return x;
  const isView = ArrayBuffer.isView(x);
  if (!isView && !require("node:util/types").isAnyArrayBuffer(x)) return;
  const bytes = isView ? new Uint8Array(x.buffer, x.byteOffset, x.byteLength) : new Uint8Array(x);
  if (!$prelude.isHost(bytes)) return bytes;
  const copy = Buffer.allocUnsafe(bytes.length);
  return (copy.set(bytes), copy);
}
