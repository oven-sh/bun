import type { Hidden } from "../../bun/crypto/bytes.ts";
import * as digests from "../../bun/crypto/hash.ts";
import { Digest, sizeOf } from "../../bun/crypto/hash.ts";
import { scrypt as stretch } from "../../bun/crypto/scrypt.ts";
import { $numberAsked, $textAsked } from "./asked.ts";
import { Buffer } from "./bytes.ts";
import { $Digesting } from "./digesting.ts";
import { $CodedError, $CodedRangeError, $CodedTypeError, $isOutOfRange, $mustBe } from "./coded.ts";
import { $bytesFrom, $digestForKeys, $digestNamed, $encoded, $OF_BYTES, $OF_KEYS, $timingSafeEqual, $withBytes } from "./digests.ts";
import { ArrayBuffer } from "./typed.ts";
import { $someBytes, crypto } from "./webcrypto.ts";

export function timingSafeEqual<A, B>(a: A, b: B): boolean {
  return $timingSafeEqual(a, b);
}
export { crypto as webcrypto };
export type BinaryToTextEncoding = "base64" | "base64url" | "hex" | "binary";
export type BinaryLike = string | Uint8Array;
export type UUID = string;

export const subtle = crypto.subtle;

function isOver(): never {
  throw new $CodedError("ERR_CRYPTO_HASH_FINALIZED", "Digest already called");
}

function mustBeData<T>(data: T): void {
  $asMade(data, it => {
    if ($classNameOf(it) === "ArrayBuffer") $mustBe("data", "of type string or an instance of Buffer, TypedArray, or DataView", it);
  });
}

function lengthIn(options, how: Digest): int {
  const isFree = how === Digest.Shake128 || how === Digest.Shake256, length = options !== undefined && "outputLength" in options ? options.outputLength : undefined;
  if (length !== undefined && !isFree && length !== sizeOf(how)) throw new $CodedError("ERR_OSSL_EVP_NOT_XOF_OR_INVALID_LENGTH", "error:06000087:public key routines:OPENSSL_internal:NOT_XOF_OR_INVALID_LENGTH");
  check(length !== undefined || !isFree || !$mentions("process.on"));
  return length ?? (!isFree ? sizeOf(how) : how === Digest.Shake128 ? 16 : 32);
}

function finished(state: digests.Hash, length: int): Uint8Array {
  if (state.how !== Digest.Shake128 && state.how !== Digest.Shake256) return declassify(state.finish()).slice();
  const out: Hidden = new Uint8Array(length);
  state.squeeze(out);
  return declassify(out).slice();
}

export class Hash extends $Digesting {
  private isOver = false;

  constructor(
    private readonly state: digests.Hash,
    private readonly length: int,
  ) {
    super();
  }

  $pass(bytes: Buffer): Buffer | undefined {
    return void this.update(bytes);
  }

  $rest(): Buffer | undefined {
    return new Hash(this.state.copy(), this.length).digest();
  }

  update<T>(data: T, encoding: string = "utf8"): this {
    if (this.isOver) isOver();
    mustBeData(data);
    $withBytes(data, encoding, bytes => this.state.update(bytes));
    return this;
  }

  digest(encoding?) {
    if (this.isOver) isOver();
    this.isOver = true;
    return $encoded(finished(this.state, this.length), encoding);
  }

  copy(options?): Hash {
    if (this.isOver) isOver();
    return new Hash(this.state.copy(), lengthIn(options, this.state.how));
  }
}

export class Hmac extends $Digesting {
  private isOver = false;

  constructor(private readonly state: digests.Hmac) {
    super();
  }

  $pass(bytes: Buffer): Buffer | undefined {
    return void this.update(bytes);
  }

  $rest(): Buffer | undefined {
    return this.digest();
  }

  update<T>(data: T, encoding: string = "utf8"): this {
    if (this.isOver) isOver();
    mustBeData(data);
    $withBytes(data, encoding, bytes => this.state.update(bytes));
    return this;
  }

  digest(encoding?) {
    const all = this.isOver ? new Uint8Array(0) : declassify(this.state.finish()).slice();
    this.isOver = true;
    return $encoded(all, encoding);
  }
}

export function createHash($algorithm: string, options?): Hash {
  const how = $digestNamed($algorithm);
  if (how === null) throw new Error("Digest method not supported");
  return new Hash(new digests.Hash(how), lengthIn(options, how));
}

export function createHmac<K>($hmac: string, key: K, options?): Hmac {
  const how = $digestForKeys($hmac);
  return $withBytes(key, options !== undefined && "encoding" in options ? options.encoding : "utf8", bytes => new Hmac(new digests.Hmac(how, bytes)), "key", $OF_KEYS);
}

function toldOrHex(bytes: Uint8Array, options) {
  if (!("outputEncoding" in options)) return $encoded(bytes, "hex");
  const how: string = options.outputEncoding ?? "hex";
  return $encoded(bytes, how);
}

export function hash<T>($algorithm: string, data: T, encoding?) {
  const how = $digestNamed($algorithm);
  if (how === null) throw new Error("Digest method " + $algorithm + " is not supported");
  const state = new digests.Hash(how);
  mustBeData(data);
  $withBytes(data, "utf8", bytes => state.update(bytes), "input");
  if (encoding === undefined) return $encoded(finished(state, lengthIn(undefined, how)), "hex");
  if ($kindOf(encoding) === $Kind.Object) return toldOrHex(finished(state, lengthIn(encoding, how)), encoding);
  return $encoded(finished(state, lengthIn(undefined, how)), encoding);
}

function within(name: string, x: number, least: int): int {
  if (!(x >= least && x <= 2147483647)) $isOutOfRange(name, ">= " + least + " && <= 2147483647", x);
  return Math.trunc(x);
}

function whole(name: string, x: number, least: int): int {
  if (!Number.isInteger(x)) $isOutOfRange(name, "an integer", x);
  return within(name, x, least);
}

export function randomUUID(options?): string {
  return crypto.randomUUID();
}

export function getRandomValues<T extends Copy>(into: T): T {
  return crypto.getRandomValues(into);
}

export function randomBytes($size: number, done?) {
  const made = new Buffer(within("size", $size, 0));
  fillRandomly(made.$items);
  if (done === undefined) return made;
  $callSoon(done, null, made);
}

export function randomFillSync<T extends Copy>(into: T, $offset: number = 0, $size?: number): T {
  const isWrong = (): int => $mustBe("buf", "an instance of ArrayBuffer or ArrayBufferView", into);
  const width = $asMade(into, (it): int => ($kindOf(it) === $Kind.Typed ? it.BYTES_PER_ELEMENT : $hasMember(it, "byteLength") ? 1 : isWrong()), "Typed byteLength", isWrong), offset = $offset * width;
  $withBytes(into, "", all => {
    if (!(offset >= 0 && offset <= all.length)) $isOutOfRange("offset", ">= 0 && <= " + all.length, offset);
    const at: int = Math.trunc(offset), size = $size === undefined ? all.length - at : within("size", $size * width, 0);
    if (at + size > all.length) $isOutOfRange("size + offset", "<= " + all.length, at + size);
    fillRandomly(all.subarray(at, at + size));
  });
  return into;
}

function safe(name: string, x): number {
  return typeof x === "number" && Number.isSafeInteger(x) ? x : $mustBe(name, "a safe integer", x);
}

function between(least, most): number {
  const min = safe("min", least), max = safe("max", most);
  if (max <= min) $isOutOfRange("max", 'greater than the value of "min" (' + $str(min) + ")", max);
  const range = max - min, limit = 281474976710656 - (281474976710656 % range);
  if (range > 281474976710655) $isOutOfRange("max - min", "<= 281474976710655", range);
  for (;;) {
    const bytes = $someBytes(6), x = load32(bytes, 0) * 65536 + load16(bytes, 4);
    if (x < limit) return min + (x % range);
  }
}

export function randomInt(a, b?, c?) {
  if (typeof b === "function") process.nextTick(b, undefined, between(0, a));
  else if (c !== undefined) process.nextTick(c, undefined, between(a, b));
  else return b === undefined ? between(0, a) : between(a, b);
}

export function pbkdf2Sync<P, S>(password: P, salt: S, $iterations: number, $keylen: number, $digest: string): Buffer {
  const count = whole("iterations", $iterations, 1), made: Hidden = new Uint8Array(whole("keylen", $keylen, 0));
  if ($keylen === 0) throw new Error("PBKDF2 derivation failed");
  digests.pbkdf2($digestForKeys($digest), $bytesFrom(password, "password", $OF_BYTES), $bytesFrom(salt, "salt", $OF_BYTES), count, made);
  return Buffer.$of(declassify(made).slice());
}

export function pbkdf2<P, S>(password: P, salt: S, $iterations: number, $keylen: number, $digest: string, done): void {
  $callSoon(done, null, pbkdf2Sync(password, salt, $iterations, $keylen, $digest));
}

function option(options, name, other, otherwise: number): number {
  const one = options != null && name in options ? options[name] : undefined, two = options != null && other in options ? options[other] : undefined;
  if (one !== undefined && two !== undefined) throw new $CodedTypeError("ERR_INCOMPATIBLE_OPTION_PAIR", 'Option "' + name + '" cannot be used in combination with option "' + other + '"');
  return (one ?? two) || otherwise;
}

function isInvalid(code: string, why: string): never {
  throw new $CodedRangeError("ERR_CRYPTO_INVALID_SCRYPT_PARAMS", "Invalid scrypt params: error:060000" + code + ":public key routines:OPENSSL_internal:" + why);
}

export function scryptSync<P, S>(password: P, salt: S, $keylen: number, options?): Buffer {
  const made: Hidden = new Uint8Array(whole("keylen", $keylen, 0)), cost = whole("N", option(options, "N", "cost", 16384), 0);
  const size = whole("r", option(options, "r", "blockSize", 8), 0), parallel = whole("p", option(options, "p", "parallelization", 1), 0);
  if (cost < 2 || (cost & (cost - 1)) !== 0 || size * parallel > 1073741823 || (size === 1 && cost >= 65536)) isInvalid("85", "INVALID_PARAMETERS");
  if (128 * size * (parallel + cost + 1) > option(options, "maxmem", "", 33554432)) isInvalid("84", "MEMORY_LIMIT_EXCEEDED");
  stretch($bytesFrom(password, "password", $OF_BYTES), $bytesFrom(salt, "salt", $OF_BYTES), cost, size, parallel, made);
  return Buffer.$of(declassify(made).slice());
}

export function scrypt<P, S>(password: P, salt: S, $keylen: number, options, done?): void {
  if (typeof options === "function") $callSoon(options, null, scryptSync(password, salt, $keylen));
  else $callSoon(done, null, scryptSync(password, salt, $keylen, options));
}

export function hkdfSync<K, S, I>($digest: string, key: K, salt: S, info: I, $length: number): ArrayBuffer {
  const how = $digestForKeys($digest), secret = $bytesFrom(key, "ikm", "of type string or an instance of SecretKeyObject, ArrayBuffer, TypedArray, DataView, or Buffer"), kinds = "of type string, ArrayBuffer, TypedArray, Buffer";
  const first = $bytesFrom(salt, "salt", kinds), more = $bytesFrom(info, "info", kinds), size = whole("length", $length, 0);
  if (more.length > 1024) $isOutOfRange("info", "must not contain more than 1024 bytes", more.length);
  if (size > 255 * sizeOf(how)) throw new $CodedRangeError("ERR_CRYPTO_INVALID_KEYLEN", "Invalid key length");
  const made: Hidden = new Uint8Array(size);
  digests.hkdfExpand(how, digests.hkdfExtract(how, first, secret), more, made);
  return Buffer.$of(declassify(made).slice()).buffer;
}

export function hkdf<K, S, I>($digest: string, key: K, salt: S, info: I, $length: number, done): void {
  $callSoon(done, null, hkdfSync($digest, key, salt, info, $length));
}

export { Cipheriv2 as Cipheriv, createCipheriv, createDecipheriv, Decipheriv2 as Decipheriv } from "./ciphers.ts";
