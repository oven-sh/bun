// Bun.hash, and questions about bytes.

const cell = Buffer.alloc(8);
/** In the order of static_tier_utilities.rs. */
const KINDS =
  "wyhash adler32 crc32 cityHash32 cityHash64 xxHash32 xxHash64 xxHash3 murmur32v2 murmur32v3 murmur64v2 rapidhash".split(
    " ",
  );
function hasher(name, kind) {
  const isShort = name.includes("32");
  const hash = (data, seed = 0) => {
    const input = typeof data === "string" ? data : $typedArrayOf(data);
    if (
      input === undefined ||
      (typeof seed === "number" && !(Number.isInteger(seed) && seed >= -(2 ** 31) && seed < 2 ** 51))
    )
      return $leaveToEngine(`Bun.hash.${KINDS[kind]}`, data, seed);
    if (seed && (typeof seed === "number" || typeof seed === "bigint"))
      cell.writeBigUInt64LE(BigInt.asUintN(64, BigInt(seed)));
    else cell.fill(0);
    $sys.quickHash(kind, input, cell);
    return isShort ? cell.readUInt32LE(0) : cell.readBigUInt64LE(0);
  };
  return Object.defineProperty(hash, "name", { value: name });
}
$provideLazily("Bun.hash", () =>
  Object.assign(hasher("hash", 0), Object.fromEntries(KINDS.map((name, kind) => [name, hasher(name, kind)]))),
);

function isText(name, x, isASCII) {
  const bytes = x instanceof DataView ? undefined : $typedArrayOf(x);
  return bytes && (bytes.length || !bytes.buffer.detached)
    ? $sys.bytesAreText(bytes, isASCII)
    : $leaveToEngine(`node:buffer.${name}`, x);
}
$provide("node:buffer.isUtf8", function isUtf8(x) {
  return isText("isUtf8", x, false);
});
$provide("node:buffer.isAscii", function isAscii(x) {
  return isText("isAscii", x, true);
});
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
