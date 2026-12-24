// Output that has to wait is copied, since the program may change its buffer. Many slow peers may wait for the same large one.
// So that is copied in blocks, which they share for as long as the buffer still has the same bytes there.

const [MAX_UNSHARED, BLOCK] = [64 * 1024, 128 * 1024];
/** For each buffer, a weak reference to the last copy of each of its blocks. */
const blocksOf = new WeakMap();
/** The same for all texts, by the hash of a block. To keep a new text instead would also keep what has been sent of it. */
const blocksOfTexts = new Map();
let mostOfTexts = 0;
/** For bytes that have just been made, the view of the engine's that they are from, or for a text its offset from the start of a block. */
const origins = new WeakMap();
/** As in hashes.js. */
const WYHASH = 0;

/** The substrings and sums of a text have its blocks. Other blocks are counted from the end, since the start is more likely to vary. */
function offsetOf(text, length) {
  const offset = length === text.length ? $prelude.offsetOfText(text) : -1;
  return (offset < 0 ? -length : offset) & (BLOCK - 1);
}
function withOrigin(bytes, chunk) {
  if (bytes.length <= MAX_UNSHARED || bytes === chunk) return bytes;
  if (typeof chunk === "string") origins.set(bytes, offsetOf(chunk, bytes.length));
  else if ($prelude.isHost(chunk)) origins.set(bytes, chunk);
  return bytes;
}
/** So many bytes after these, one of their blocks would end. */
function sizeBehind(bytes) {
  const origin = bytes.length > MAX_UNSHARED && origins.get(bytes);
  return typeof origin === "number" ? -(origin + bytes.length) & (BLOCK - 1) : $prelude.sizeBehind(bytes);
}
function tidyBlocksOfTexts() {
  if (blocksOfTexts.size < mostOfTexts) return blocksOfTexts;
  blocksOfTexts.forEach((weak, hash) => weak.deref() || blocksOfTexts.delete(hash));
  mostOfTexts = 2 * blocksOfTexts.size + 1024;
  return blocksOfTexts;
}

function plainCopy(bytes, sent, most) {
  const pieces = [];
  for (; most && bytes.length - sent > most; sent += most) pieces.push($copyOfRange(bytes, sent, sent + most));
  return (pieces.push($copyOfRange(bytes, Math.min(sent, bytes.length), bytes.length)), [pieces, 0]);
}
/** Returns the pieces that have all bytes from "sent" on, and the offset of those in the first. "most" may limit those that are not shared. */
function copiesOf(bytes, sent, most) {
  const { length } = bytes;
  if (length - sent <= MAX_UNSHARED) return plainCopy(bytes, sent);
  const origin = origins.get(bytes);
  const isText = typeof origin === "number";
  const [buffer, start] = isText ? [null, origin] : origin ? [origin, 0] : $prelude.placeOfBytes(bytes);
  const blocks = isText ? tidyBlocksOfTexts() : blocksOf.get(buffer);
  // Most buffers are only sent once, and one large copy is quicker.
  if (!blocks) return (blocksOf.set(buffer, new Map()), plainCopy(bytes, sent, most));
  const pieces = [];
  let first = Math.max(sent - ((start + sent) % BLOCK), 0);
  for (let from = first, n = Math.floor((start + from) / BLOCK); from < length; n++) {
    const to = Math.min((n + 1) * BLOCK - start, length);
    const key = isText ? $sys.quickHash(WYHASH, bytes.subarray(from, to), 0, false) : n;
    let piece = blocks.get(key)?.deref();
    // What has been sent of a block is only worth keeping once a second peer waits for it.
    if (!piece && from < sent) from = first = sent;
    if (piece?.length !== to - from || !$prelude.hasBytesAt(bytes, from, piece))
      blocks.set(key, new (require("./references").WeakRef)((piece = $copyOfRange(bytes, from, to))));
    (pieces.push(piece), (from = to));
  }
  return [pieces, sent - first];
}

module.exports = { MAX_UNSHARED, copiesOf, sizeBehind, withOrigin };
