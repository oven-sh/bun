import { isEqual } from "../../bun/crypto/bytes.ts";
import { Digest } from "../../bun/crypto/hash.ts";
import { $bytesOf, $textIn, Buffer } from "./bytes.ts";
import { $CodedRangeError, $CodedTypeError, $mustBe } from "./coded.ts";

/** In the order of `Digest` */
const NAMES =
  " md4 | md5 rsa-md5 md5withrsaencryption ssl3-md5 | ripemd160 rsa-ripemd160 ripemd ripemd-160 ripemd160withrsa rmd160 | md5-sha1 " +
  "| sha1 rsa-sha1 rsa-sha1-2 sha-1 sha1withrsaencryption ssl3-sha1 sha128 dss1 | sha224 rsa-sha224 sha-224 sha2-224 sha224withrsaencryption " +
  "| sha256 rsa-sha256 sha-256 sha2-256 sha256withrsaencryption | sha384 rsa-sha384 sha-384 sha2-384 sha384withrsaencryption " +
  "| sha512 rsa-sha512 sha-512 sha2-512 sha512withrsaencryption " +
  "| sha512-224 rsa-sha512/224 sha-512/224 sha2-512/224 sha512-224withrsaencryption sha-512224 " +
  "| sha512-256 rsa-sha512/256 sha-512/256 sha2-512/256 sha512-256withrsaencryption " +
  "| sha3-224 rsa-sha3-224 id-rsassa-pkcs1-v1_5-with-sha3-224 | sha3-256 rsa-sha3-256 id-rsassa-pkcs1-v1_5-with-sha3-256 " +
  "| sha3-384 rsa-sha3-384 id-rsassa-pkcs1-v1_5-with-sha3-384 | sha3-512 rsa-sha3-512 id-rsassa-pkcs1-v1_5-with-sha3-512 " +
  "| shake128 | shake256 | blake2s256 blake2s-256 | blake2b256 | blake2b512 blake2b-512 ";

let lastName = "md4";
let last = Digest.Md4;

/** It traps on names that look like one which is not listed. */
export function $digestNamed(name: string): Digest | null {
  if (name === lastName) return last;
  const lower = asciiLower(name) ?? "", at = lower.includes(" ") || lower.includes("|") ? -1 : NAMES.indexOf(" " + lower + " ");
  check(at >= 0 || !lower.includes("shake"));
  if (at < 0) return null;
  lastName = name;
  return (last = (NAMES.slice(0, at).split("|").length - 1) as Digest);
}

export function $digestForKeys(name: string): Digest {
  const how = $digestNamed(name);
  if (how === null || how === Digest.Shake128 || how === Digest.Shake256 || how === Digest.Blake2s256) throw new $CodedTypeError("ERR_CRYPTO_INVALID_DIGEST", "Invalid digest: " + name);
  return how;
}

function withText<R>(s: string, encoding: string, use: (bytes: Uint8Array) => R): R {
  if (encoding === "utf8" || encoding === "utf-8") return withUtf8(s, use);
  if (encoding === "hex" && (s.length & 1) === 1) throw new $CodedTypeError("ERR_INVALID_ARG_VALUE", "The argument 'encoding' is invalid for data of length " + s.length + ". Received 'hex'");
  check(Buffer.isEncoding(encoding));
  return use($bytesOf(s, encoding));
}

const OF_DATA = "of type string or an instance of Buffer, TypedArray, or DataView";
export const $OF_BYTES = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, or DataView";
export const $OF_KEYS = "of type string or an instance of ArrayBuffer, Buffer, TypedArray, DataView, KeyObject, or CryptoKey";

export function $withBytes<T, R>(x: T, encoding: string, use: (bytes: Uint8Array) => R, name: string = "data", kinds: string = OF_DATA): R {
  return $asMade(x, (it): R => {
    if (typeof it === "string") return withText(it, encoding, use);
    if ($classNameOf(it) === "Uint8Array" || $classNameOf(it) === "Buffer") return use(it);
    if ($classNameOf(it) === "ArrayBuffer" || $classNameOf(it) === "SharedArrayBuffer") return use(it.$bytes);
    if ($classNameOf(it) === "DataView") return use(it.buffer.$bytes.subarray(it.byteOffset, it.byteOffset + it.byteLength));
    if ($hasMember(it, "$secret")) return kinds.includes("KeyObject") ? use(it.$secret().$items) : $mustBe(name, kinds, it);
    if (!$isDynamic(x) && it != null) $refuse("This takes a string or bytes");
    if ($kindOf(it) === $Kind.Typed) return use(it.$all());
    $mustBe(name, kinds, it);
  }, "ArrayBuffer Typed DataView KeyObject", (): R => $mustBe(name, kinds, x));
}

export function $bytesFrom<T>(x: T, name: string = "data", kinds: string = OF_DATA): Uint8Array {
  return $withBytes(x, "utf8", bytes => bytes.slice(), name, kinds);
}

declare function $isWrittenOver(name): boolean;

export function $encoded(bytes: Uint8Array, encoding) {
  if (encoding === undefined || ($isWrittenOver("buffer") && encoding === "buffer")) return Buffer.$of(bytes.slice());
  check(Buffer.isEncoding(encoding));
  return $textIn(bytes, encoding);
}

export function $areBytes<T>(x: T): boolean {
  return $asMade(x, (it): boolean => $kindOf(it) === $Kind.Typed || ["ArrayBuffer", "SharedArrayBuffer", "DataView"].includes($classNameOf(it)));
}

export function $timingSafeEqual<A, B>(a: A, b: B): boolean {
  if (!$areBytes(a) || !$areBytes(b)) throw new $CodedTypeError("ERR_INVALID_ARG_TYPE", 'The "buf' + ($areBytes(a) ? 2 : 1) + '" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView.');
  return $withBytes(a, "", first =>
    $withBytes(b, "", (second): boolean => {
      if (first.length !== second.length) throw new $CodedRangeError("ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH", "Input buffers must have the same byte length");
      return isEqual(first, second);
    }),
  );
}
