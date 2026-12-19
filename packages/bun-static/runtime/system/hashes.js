// Hashes, random integers, and questions about bytes.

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

const ENCODINGS = ["hex", "base64", "base64url"];
const digestOf = (name, input, encoding) => require("node:crypto").createHash(name).update(input).digest(encoding);
/** Its objects are the engine's. */
function hasherClass(name, byteLength) {
  const key = `Bun.${name}`;
  const { [name]: C } = {
    [name]: function (...args) {
      return Reflect.construct($inEngine(key), args, new.target === C ? $inEngine(key) : new.target);
    },
  };
  function hash(data, encoding) {
    const input = typeof data === "string" ? data : $typedArrayOf(data);
    if (input === undefined || !(encoding === undefined || ENCODINGS.includes(encoding)))
      return $inEngine(key).hash(data, encoding);
    return encoding ? digestOf(name, input, encoding) : new Uint8Array(digestOf(name, input));
  }
  return $standsFor(Object.assign(C, { byteLength, hash }), key);
}
$provideLazily("Bun.SHA256", () => hasherClass("SHA256", 32));
$provide("node:crypto.hash", function hash(name, data, encoding = "hex") {
  const isOurs =
    typeof name === "string" &&
    /^(md5|sha(1|224|256|384|512))$/.test(name) &&
    (encoding === "buffer" || ENCODINGS.includes(encoding));
  return isOurs && (typeof data === "string" || ArrayBuffer.isView(data))
    ? digestOf(name, data, encoding === "buffer" ? undefined : encoding)
    : $leaveToEngine("node:crypto.hash", name, data, encoding);
});
// Its other methods give it to the engine.
let subtle;
$provideAccessor(
  "crypto.subtle",
  () => (subtle ??= $prelude.crossesAs(Object.create(SubtleCrypto.prototype), () => $inEngine("crypto.subtle"))),
  () => {},
);
$provideLazily("node:crypto.subtle", () => crypto.subtle);
$provide("SubtleCrypto.prototype.digest", function digest(algorithm, data) {
  const name = $isObject(algorithm) ? algorithm.name : algorithm;
  const input =
    this === crypto.subtle && typeof name === "string" && /^SHA-(1|256|384|512)$/i.test(name) && $typedArrayOf(data);
  if (!(input?.buffer instanceof ArrayBuffer))
    return $prelude.original("SubtleCrypto.prototype.digest").apply(this, arguments);
  return new Promise(resolve => $prelude.soon(resolve, new Uint8Array(digestOf(name, input)).buffer));
});
$provide("node:crypto.randomInt", function randomInt(...args) {
  const [least, end] = args[1] === undefined ? [0, args[0]] : args;
  const range = Number.isSafeInteger(least) && Number.isSafeInteger(end) ? end - least : 0;
  if (range <= 0 || range >= 2 ** 48 || args[2] !== undefined) return $leaveToEngine("node:crypto.randomInt", ...args);
  // A draw from the last, incomplete round would favor the low results.
  for (;;) {
    const drawn = require("node:crypto").randomBytes(6).readUIntLE(0, 6);
    if (drawn < 2 ** 48 - (2 ** 48 % range)) return least + (drawn % range);
  }
});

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
