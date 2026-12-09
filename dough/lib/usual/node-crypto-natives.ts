// What engine/host/js/crypto-*.js and webcrypto.js ask of `binding`. All is done at once.
import { argon2 as stretchHard, Kind } from "../../bun/crypto/argon2.ts";
import { isSame as isSameSecret } from "../../bun/crypto/bytes.ts";
import type { Hidden } from "../../bun/crypto/bytes.ts";
import { Authenticated, ByBytes, Cipher, InBlocks, InStream, Mode, unwrap, wrap as wrapUp } from "../../bun/crypto/cipher.ts";
import * as digests from "../../bun/crypto/hash.ts";
import { Digest, Hash, Hmac, sizeOf } from "../../bun/crypto/hash.ts";
import { macOf, sealed, Sealing } from "../../bun/crypto/labours.ts";
import { Fish, FishInStream, Rc2, Rc4 } from "../../bun/crypto/old-ciphers.ts";
import * as primes from "../../bun/crypto/primes.ts";
import { bitsOf } from "../../bun/crypto/rsa.ts";
import { scrypt as stretch } from "../../bun/crypto/scrypt.ts";
import { Buffer } from "./bytes.ts";
import { $bytesFrom, $withBytes } from "./digests.ts";
import { $someBytes, crypto } from "./webcrypto.ts";

const MOST = 2147483647;

export function $whole(x: unknown, least: number, most: number): int {
  check(typeof x === "number" && Number.isInteger(x) && x >= least && x <= most);
  return Math.trunc(x as number);
}

export function $digestIn(x: unknown): Digest {
  return $whole(x, Digest.Md4, Digest.Blake2b512) as Digest;
}

export function $buffer(bytes: Own<Uint8Array | null>): unknown {
  return bytes === null ? null : Buffer.$of(bytes);
}

export function $revealed(secret: Own<Hidden | null>): unknown {
  return secret === null ? null : Buffer.$of(declassify(secret).slice());
}

function hidden(length: unknown): Hidden {
  return new Uint8Array($whole(length, 0, MOST));
}

function finished(h: Hash, length: int): Uint8Array {
  if (h.how !== Digest.Shake128 && h.how !== Digest.Shake256) return declassify(h.finish()).slice();
  const out: Hidden = new Uint8Array(length < 0 ? sizeOf(h.how) : length);
  h.squeeze(out);
  return declassify(out).slice();
}

class Digesting {
  constructor(readonly $state: Hash | Hmac) {}
}

export function newHash(how: unknown): unknown {
  return new Digesting(new Hash($digestIn(how)));
}

export function newMac(how: unknown, key: unknown): unknown {
  return $withBytes(key, "utf8", bytes => new Digesting(new Hmac($digestIn(how), bytes)));
}

export function feed(to: Digesting, data: unknown): void {
  $withBytes(data, "utf8", bytes => to.$state.update(bytes));
}

export function finish({ $state: state }: Digesting, length: unknown): unknown {
  return $buffer(state instanceof Hash ? finished(state, $whole(length, -1, MOST)) : declassify(state.finish()).slice());
}

export function copy({ $state: state }: Digesting): unknown {
  return new Digesting(state.copy());
}

export function digest(how: unknown, data: unknown, length: unknown): unknown {
  const h = new Hash($digestIn(how));
  $withBytes(data, "utf8", bytes => h.update(bytes));
  return $buffer(finished(h, $whole(length ?? -1, -1, MOST)));
}
export { digest as digestLater };

export function mac(how: unknown, key: unknown, data: unknown): unknown {
  return $buffer(macOf($digestIn(how), $bytesFrom(key), $bytesFrom(data)));
}

export function pbkdf2(how: unknown, password: unknown, salt: unknown, count: unknown, length: unknown): unknown {
  const out = hidden(length);
  digests.pbkdf2($digestIn(how), $bytesFrom(password), $bytesFrom(salt), $whole(count, 1, 4294967295), out);
  return $revealed(out);
}

export function hkdf(digest: unknown, key: unknown, salt: unknown, info: unknown, length: unknown): unknown {
  const how = $digestIn(digest), out: Hidden = new Uint8Array($whole(length, 0, 255 * sizeOf(how)));
  digests.hkdfExpand(how, digests.hkdfExtract(how, $bytesFrom(salt), $bytesFrom(key)), $bytesFrom(info), out);
  return $revealed(out);
}

export function scrypt(password: unknown, salt: unknown, cost: unknown, size: unknown, parallel: unknown, length: unknown): unknown {
  const out = hidden(length);
  stretch($bytesFrom(password), $bytesFrom(salt), 1 << $whole(cost, 1, 30), $whole(size, 1, MOST), $whole(parallel, 1, MOST), out);
  return $revealed(out);
}

export function argon2(message: unknown, nonce: unknown, lanes: unknown, length: unknown, memory: unknown, passes: unknown, secret: unknown, extra: unknown, type: unknown): unknown {
  const out = hidden(length), kind = $whole(type, Kind.D, Kind.Id) as Kind;
  stretchHard(kind, $bytesFrom(message), $bytesFrom(nonce), $bytesFrom(secret), $bytesFrom(extra), $whole(lanes, 1, 16777215), $whole(memory, 0, 4294967295), $whole(passes, 1, 4294967295), out);
  return $revealed(out);
}

class Ciphering {
  constructor(readonly $cipher: Cipher) {}
}

function expectKey(key: Uint8Array, isAes: boolean): void {
  if (key.length !== 16 && key.length !== 24 && key.length !== (isAes ? 32 : 8)) throw new RangeError("Invalid key length");
}

export function newCipher(how: unknown, isAes: boolean, decrypts: boolean, secret: unknown, start: unknown): unknown {
  const mode = $whole(how, Mode.Ecb, Mode.Cfb8) as Mode, key = $bytesFrom(secret), iv = $bytesFrom(start);
  expectKey(key, isAes || mode > Mode.Cbc);
  if (mode === Mode.Gcm ? iv.length === 0 : iv.length !== (mode === Mode.Ecb ? 0 : isAes || mode > Mode.Cbc ? 16 : 8)) throw new RangeError("Invalid initialization vector");
  if (mode === Mode.Cfb8) return new Ciphering(new ByBytes(key, iv, decrypts));
  return new Ciphering(mode === Mode.Gcm ? new Authenticated(key, iv, decrypts) : mode > Mode.Cbc ? new InStream(mode, key, iv, decrypts) : new InBlocks(isAes, key, iv, decrypts, null));
}

export function newOldCipher(name: string, decrypts: boolean, secret: unknown, start: unknown): unknown {
  const key = $bytesFrom(secret), iv = $bytesFrom(start);
  if (name === "rc4") return new Ciphering(new Rc4(key));
  check(iv.length === 8);
  if (name === "bf-cfb") return new Ciphering(new FishInStream(key, iv, decrypts));
  const of = name === "rc2-cbc" || name === "rc2-40-cbc" ? new Rc2(key, name === "rc2-cbc" ? 16 : 5, decrypts) : new Fish(key, decrypts);
  return new Ciphering(new InBlocks(false, key, iv.subarray(0, name === "bf-ecb" ? 0 : 8), decrypts, of));
}

export function cipher({ $cipher: c }: Ciphering, data: unknown): unknown {
  return $withBytes(data, "utf8", bytes => {
    const out = new Uint8Array(c instanceof InBlocks ? c.readyAfter(bytes.length) : bytes.length);
    return $buffer(out.slice(0, c.update(bytes, out)));
  });
}

export function setPadding({ $cipher: c }: Ciphering, pads: boolean): void {
  if (c instanceof InBlocks) c.pads = pads;
}

export function lastBlock({ $cipher: c }: Ciphering): unknown {
  if (!(c instanceof InBlocks) || (!c.pads && c.count === 0)) return Buffer.alloc(0);
  if (!c.pads && c.count < c.size) return "DATA_NOT_MULTIPLE_OF_BLOCK_LENGTH";
  if (c.decrypts && c.count !== c.size) return "WRONG_FINAL_BLOCK_LENGTH";
  const out = new Uint8Array(16), n = c.finish(out);
  return n < 0 ? "BAD_DECRYPT" : $buffer(out.slice(0, n));
}

export function authenticate(it: Ciphering, data: unknown): void {
  $withBytes(data, "utf8", bytes => (it.$cipher as Authenticated).gcm.authenticate(bytes));
}

export function tag(it: Ciphering): unknown {
  return $buffer(declassify((it.$cipher as Authenticated).gcm.finish()).slice());
}

export function hasTag(it: Ciphering, tag: unknown): boolean {
  const given = $bytesFrom(tag);
  return given.length > 0 && declassify(isSameSecret((it.$cipher as Authenticated).gcm.finish().subarray(0, given.length), given));
}

export function seal(kind: unknown, opens: unknown, secret: unknown, start: unknown, extra: unknown, data: unknown, length: unknown): unknown {
  const how = $whole(kind, Sealing.Cbc, Sealing.ChaCha) as Sealing, tag = $whole(length, 0, 16), key = $bytesFrom(secret), iv = $bytesFrom(start);
  expectKey(key, true);
  if (how === Sealing.Cbc ? iv.length !== 16 : how === Sealing.Gcm ? iv.length === 0 : key.length !== 32 || iv.length !== 12 || tag !== 16) return null;
  return $buffer(sealed(how, opens === true, key, iv, $bytesFrom(extra), $bytesFrom(data), tag));
}

export function wrap(secret: unknown, given: unknown, wraps: unknown): unknown {
  const key = $bytesFrom(secret), data = $bytesFrom(given);
  expectKey(key, true);
  if (data.length % 8 !== 0 || data.length < (wraps === true ? 16 : 24)) return null;
  return wraps === true ? $buffer(wrapUp(key, data)) : $revealed(unwrap(key, data));
}

export function fillByChance(into: unknown): unknown {
  $withBytes(into, "utf8", bytes => fillRandomly(bytes));
  return into;
}
export { fillByChance as fillRandomly };

export function randomLater(size: unknown): unknown {
  return fillByChance(Buffer.alloc($whole(size, 0, MOST)));
}

export function randomNumber(): number {
  const bytes = $someBytes(6);
  return load32(bytes, 0) * 65536 + load16(bytes, 4);
}

export function uuid(version: unknown): string {
  const any = crypto.randomUUID(), now = Date.now().toString(16).padStart(12, "0");
  return version === 7 ? now.slice(0, 8) + "-" + now.slice(8) + "-7" + any.slice(15) : any;
}

export function isSame(a: unknown, b: unknown): boolean {
  return declassify(isSameSecret($bytesFrom(a), $bytesFrom(b)));
}

function odd(x: unknown, least: int): Uint8Array {
  const n = $bytesFrom(x);
  if (n.length === 0 || n[0] === 0 || (n[n.length - 1] & 1) === 0 || bitsOf(n) < least || n.length > 4096) throw new RangeError("Invalid modulus");
  return n;
}

export function power(x: unknown, exponent: unknown, modulus: unknown): unknown {
  const base = $bytesFrom(x), n = odd(modulus, 2);
  if (base.length > n.length) throw new RangeError("Invalid base");
  return $revealed(primes.power(base, conceal($bytesFrom(exponent)), n, bitsOf(n)));
}

export function isPrime(candidate: unknown, checks: unknown): boolean {
  const n = odd(candidate, 65);
  return primes.isProbablyPrime(n, bitsOf(n), $whole(checks, 0, MOST));
}

export function newPrime(size: unknown): unknown {
  return $revealed(primes.randomPrime($whole(size, 65, 32768)));
}
