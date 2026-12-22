// Bun.hash, and questions about bytes.

/** In the order of static_tier_utilities.rs. */
const KINDS =
  "wyhash adler32 crc32 cityHash32 cityHash64 xxHash32 xxHash64 xxHash3 murmur32v2 murmur32v3 murmur64v2 rapidhash".split(
    " ",
  );
function hasher(name, kind) {
  const isShort = name.includes("32");
  const hash = (data, seed = 0) => {
    const isUsual = seed === 0 || typeof seed !== "number" || (seed % 1 === 0 && seed >= -(2 ** 31) && seed < 2 ** 51);
    const result = isUsual
      ? ($sys.quickHash(kind, data, seed, isShort) ?? $sys.quickHash(kind, $typedArrayOf(data), seed, isShort))
      : undefined;
    return result ?? $leaveToEngine(`Bun.hash.${KINDS[kind]}`, data, seed);
  };
  return Object.defineProperty(hash, "name", { value: name });
}
$provideLazily("Bun.hash", () =>
  Object.assign(hasher("hash", 0), Object.fromEntries(KINDS.map((name, kind) => [name, hasher(name, kind)]))),
);

function isText(name, x, isASCII) {
  const bytes =
    x instanceof DataView || (x instanceof ArrayBuffer && require("node:util/types").isArrayBuffer(x) && x.detached)
      ? undefined
      : $typedArrayOf(x);
  return bytes && (bytes.length || !bytes.buffer.detached)
    ? $sys.bytesAreText(bytes, isASCII)
    : $leaveToEngine(`node:buffer.${name}`, x);
}
const isUtf8 = x => isText("isUtf8", x, false);
const isAscii = x => isText("isAscii", x, true);
$provide("node:buffer.isUtf8", isUtf8);
$provide("node:buffer.isAscii", isAscii);
const isOwnBytes = x => !$prelude.isHost(x) && x instanceof Uint8Array && ArrayBuffer.isView(x);
const isOffset = x => x === undefined || (typeof x === "number" && x >>> 0 === x);
$provide("Buffer.prototype.compare", function compare(other, otherFrom, otherTo, from, to) {
  const isOurs =
    isOwnBytes(this) && isOwnBytes(other) && isOffset(otherFrom) && isOffset(otherTo) && isOffset(from) && isOffset(to);
  return (
    (isOurs ? $sys.bytesOrder(this, from, to ?? this.length, other, otherFrom, otherTo ?? other.length) : undefined) ??
    $prelude.original("Buffer.prototype.compare").call(this, other, otherFrom, otherTo, from, to)
  );
});
