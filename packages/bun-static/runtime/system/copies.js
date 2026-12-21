// Output that has to wait is copied, since the program may change its buffer. Many slow peers may wait for the same large one.
// So that is copied in blocks, which they share for as long as the buffer still has the same bytes there.

const [MAX_UNSHARED, BLOCK] = [64 * 1024, 128 * 1024];
/** For each buffer, a weak reference to the last copy of each of its blocks. */
const blocksOf = new WeakMap();
/** For bytes that have just been made, the ASCII text or the view of the engine's that they are from. */
const origins = new WeakMap();

function withOrigin(bytes, chunk, encoding) {
  if (bytes.length <= MAX_UNSHARED || bytes === chunk) return bytes;
  const isUtf8 = encoding == null || encoding === "utf8" || encoding === "utf-8";
  const isAscii = typeof chunk === "string" && bytes.length === chunk.length && isUtf8;
  if (isAscii || $prelude.isHost(chunk)) origins.set(bytes, chunk);
  return bytes;
}

const plainCopy = (bytes, sent) => [[$copyOfRange(bytes, Math.min(sent, bytes.length), bytes.length)], 0];
/** Returns the pieces that have all bytes from "sent" on, and the offset of those in the first. One above MAX_UNSHARED may be a text. */
function copiesOf(bytes, sent) {
  const { length } = bytes;
  if (length - sent <= MAX_UNSHARED) return plainCopy(bytes, sent);
  const origin = origins.get(bytes);
  const isText = typeof origin === "string";
  const [buffer, start] = origin ? [origin, 0] : $prelude.placeOfBytes(bytes);
  const blocks = isText ? new Map() : blocksOf.get(buffer);
  // Most buffers are only sent once, and one large copy is quicker.
  if (!blocks) return (blocksOf.set(buffer, new Map()), plainCopy(bytes, sent));
  const pieces = [];
  const first = Math.max(sent - ((start + sent) % BLOCK), 0);
  for (let from = first, n = Math.floor((start + from) / BLOCK); from < length; n++) {
    const to = Math.min((n + 1) * BLOCK - start, length);
    let piece = blocks.get(n)?.deref();
    if (isText && to - from > MAX_UNSHARED) piece = origin.slice(from, to);
    else if (piece?.length !== to - from || !$prelude.hasBytesAt(bytes, from, piece))
      blocks.set(n, new (require("./references").WeakRef)((piece = $copyOfRange(bytes, from, to))));
    (pieces.push(piece), (from = to));
  }
  return [pieces, sent - first];
}

module.exports = { MAX_UNSHARED, copiesOf, withOrigin };
