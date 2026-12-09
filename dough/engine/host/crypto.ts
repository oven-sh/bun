"use dough";
// What js/crypto-*.js and js/webcrypto.js are made of. They check the arguments for the sake of the messages, this for the sake of what it calls.
import { conceal, declassify, hasRoomFor, heldAsInt32, load64, staleBytes, swap64, u64, withUtf8 } from "dough";
import { bcrypt } from "../../bun/crypto/bcrypt.ts";
import { argon2, Kind } from "../../bun/crypto/argon2.ts";
import { isSame } from "../../bun/crypto/bytes.ts";
import type { Hidden } from "../../bun/crypto/bytes.ts";
import { Authenticated, ByBytes, Cipher, InBlocks, InStream, Mode, unwrap, wrap } from "../../bun/crypto/cipher.ts";
import { Digest, Hash, Hmac, hkdfExpand, hkdfExtract, pbkdf2, sizeOf } from "../../bun/crypto/hash.ts";
import { Labour, macOf, sealed, Sealing } from "../../bun/crypto/labours.ts";
import { Fish, FishInStream, Rc2, Rc4 } from "../../bun/crypto/old-ciphers.ts";
import { isProbablyPrime, power, randomPrime } from "../../bun/crypto/primes.ts";
import { bitsOf } from "../../bun/crypto/rsa.ts";
import { fillByChance, orderedUuid, randomNumber, textOfUuid, uuid } from "./chance.ts";
import { scrypt } from "../../bun/crypto/scrypt.ts";
import { adler32, crc32 } from "../../bun/hash/checksums.ts";
import { decodeLoosely } from "../../bun/simd/base64.ts";
import { decodeHex } from "../../bun/simd/hex.ts";
import * as E from "../index.ts";
import { JSObject, Loose } from "../index.ts";
import type { JS } from "../index.ts";
import { encodingIn } from "./buffers.ts";
import { buffer, elsewhere, isSo, withCarrier, withSecret } from "./labours.ts";
import { copyForThread, newNodeBuffer, newUint8Array } from "./net/shared.ts";
import { Shortcuts } from "./shortcuts.ts";
import { decode, Encoding } from "./text.ts";
import { bytesOf, expose, integer } from "./system.ts";

const MOST = 2147483647;

/** Null unless the encoding has one of the usual names */
function textOf(bytes: Uint8Array, encoding: JS): string | null {
  const how = encoding === undefined ? -1 : encodingIn(encoding);
  return how < 0 ? null : decode(bytes, how as Encoding);
}

export function digestOf(v: JS): Digest {
  return integer(v, "digest", Digest.Md4, Digest.Blake2b512) as Digest;
}

function room(size: number): int {
  if (!(size <= E.MAX_BYTE_LENGTH) || !hasRoomFor(size as int)) E.throwRange("Out of memory");
  return (0 + size) as int;
}

function copyOf(bytes: Uint8Array): Uint8Array {
  room(bytes.length);
  return bytes.slice();
}

function hidden(length: JS): Hidden {
  return new Uint8Array(room(integer(length, "length", 0, MOST)));
}

abstract class Digesting extends Loose {
  /** As in Bun, statistics count a digest before it is made. */
  expected: int = 0;
  /** What has only been shown as text may be asked for again. */
  kept: Uint8Array | null = null;
  constructor() {
    super(E.rootShape(null));
  }
  abstract update(data: Uint8Array): void;
  abstract finish(length: int): Uint8Array;
  abstract copy(): Digesting;
}

function finished(h: Hash, length: int): Uint8Array {
  if (h.how !== Digest.Shake128 && h.how !== Digest.Shake256) return declassify(h.finish()).slice();
  const out: Hidden = new Uint8Array(room(length < 0 ? sizeOf(h.how) : length));
  h.squeeze(out);
  return declassify(out);
}

class Plain extends Digesting {
  constructor(private readonly hash: Hash) {
    super();
  }
  update(data: Uint8Array): void {
    this.hash.update(data);
  }
  finish(length: int): Uint8Array {
    return finished(this.hash, length);
  }
  copy(): Digesting {
    return new Plain(this.hash.copy());
  }
}

class Keyed extends Digesting {
  constructor(private readonly mac: Hmac) {
    super();
  }
  update(data: Uint8Array): void {
    this.mac.update(data);
  }
  finish(length: int): Uint8Array {
    return declassify(this.mac.finish()).slice();
  }
  copy(): Digesting {
    return new Keyed(this.mac.copy());
  }
}

function digesting(v: JS): Digesting {
  if (!(v instanceof Digesting)) E.throwType("Not a digest");
  return v;
}

export function sizeOfDigestToCome(v: unknown): int {
  return v instanceof Digesting ? v.expected : 0;
}

/** Of `Bun.CSRF`: when it was made, chance, how long it lasts, and the signature of these */
function isValidToken(token: Uint8Array, mac: Hmac, session: JS, longest: u64): boolean {
  if (token.length < 64) return false;
  const made = swap64(load64(token, 0)), now = u64(Date.now());
  const isOver = (after: u64): boolean => after > 0n && (0xffffffffffffffffn - made < after || now > made + after);
  if (isOver(swap64(load64(token, 24))) || isOver(longest)) return false;
  mac.update(token.subarray(0, 32));
  if (typeof session === "string") withUtf8(session, bytes => mac.update(bytes));
  return declassify(isSame(mac.finish(), token.subarray(32)));
}

function verifyToken(text: Uint8Array, isHex: boolean, mac: Hmac, session: JS, longest: u64): boolean {
  if (text.length > (isHex ? 192 : 128)) return false;
  const token = new Uint8Array(96);
  const length = isHex ? decodeHex(text, token) : decodeLoosely(text, token);
  return (!isHex || length * 2 === text.length) && isValidToken(token.subarray(0, length), mac, session, longest);
}

function exposeDigests(b: JSObject): void {
  expose(b, "verifyToken", 6, (self, args) => {
    const token = E.toStr(args.at(0)), how = digestOf(args.at(2)), secret = args.at(3), longest = u64(integer(args.at(5), "maxAge", 0, 9007199254740991));
    const under = (key: Uint8Array): boolean => withUtf8(token, text => verifyToken(text, args.at(1) === true, new Hmac(how, key), args.at(4), longest));
    return typeof secret === "string" ? withUtf8(secret, under) : under(bytesOf(secret, "secret"));
  });
  expose(b, "expectDigest", 2, (self, args) => void (digesting(args.at(0)).expected = integer(args.at(1), "length", 0, 4294967295)));
  expose(b, "newHash", 1, (self, args) => new Plain(new Hash(digestOf(args.at(0)))));
  expose(b, "newMac", 2, (self, args) => new Keyed(new Hmac(digestOf(args.at(0)), bytesOf(args.at(1), "key"))));
  expose(b, "feed", 2, (self, args) => {
    const to = digesting(args.at(0)), data = args.at(1);
    if (typeof data === "string") withUtf8(data, bytes => to.update(bytes));
    else to.update(bytesOf(data, "data"));
    return undefined;
  });
  expose(b, "finish", 3, (self, args) => {
    const all = digesting(args.at(0));
    all.expected = 0;
    const digest = all.kept?.slice() ?? all.finish(integer(args.at(1), "length", -1, MOST)), text = textOf(digest, args.at(2));
    if (text === null) return newNodeBuffer(digest);
    all.kept = digest;
    return text;
  });
  expose(b, "copy", 1, (self, args) => digesting(args.at(0)).copy());
  expose(b, "digest", 5, (self, args) => {
    const h = new Hash(digestOf(args.at(0))), data = args.at(1);
    if (typeof data === "string") withUtf8(data, bytes => h.update(bytes));
    else h.update(bytesOf(data, "data"));
    const digest = finished(h, integer(args.at(2), "length", -1, MOST));
    return textOf(digest, args.at(3)) ?? (args.at(4) === true ? newUint8Array(digest) : newNodeBuffer(digest));
  });
  expose(b, "digestLater", 2, (self, args) => elsewhere(Labour.Digest, [digestOf(args.at(0))], [copyForThread(bytesOf(args.at(1), "data"))]));
  expose(b, "mac", 3, (self, args) => {
    const how = digestOf(args.at(0)), key = bytesOf(args.at(1), "key"), data = bytesOf(args.at(2), "data");
    return data.length > 32768 ? withCarrier(Labour.Mac, key, data, [how]) : buffer(macOf(how, key, data));
  });
  expose(b, "pbkdf2", 6, (self, args) => {
    const how = digestOf(args.at(0)), password = bytesOf(args.at(1), "password"), salt = bytesOf(args.at(2), "salt");
    const count = integer(args.at(3), "iterations", 1, 4294967295), out = hidden(args.at(4));
    if (args.at(5) === true && count * Math.ceil(out.length / sizeOf(how)) > 200) {
      return withCarrier(Labour.Pbkdf2, password, salt, [out.length, how, count]);
    }
    pbkdf2(how, password, salt, count, out);
    return buffer(declassify(out));
  });
  expose(b, "hkdf", 5, (self, args) => {
    const how = digestOf(args.at(0));
    const out: Hidden = new Uint8Array(integer(args.at(4), "length", 0, 255 * sizeOf(how)));
    hkdfExpand(how, hkdfExtract(how, bytesOf(args.at(2), "salt"), bytesOf(args.at(1), "key")), bytesOf(args.at(3), "info"), out);
    return buffer(declassify(out));
  });
  expose(b, "scrypt", 7, (self, args) => {
    const cost = 2 ** integer(args.at(2), "cost", 1, 30), size = integer(args.at(3), "blockSize", 1, MOST), parallel = integer(args.at(4), "parallelization", 1, MOST);
    room(128.0 * size * (cost + 2 + parallel));
    const out = hidden(args.at(5)), password = bytesOf(args.at(0), "password"), salt = bytesOf(args.at(1), "salt");
    if (args.at(6) === true) return withCarrier(Labour.Scrypt, password, salt, [out.length, (0 + cost) as int, size, parallel]);
    scrypt(password, salt, cost as int, size, parallel, out);
    return buffer(declassify(out));
  });
  expose(b, "bcrypt", 4, (self, args) => {
    const cost = integer(args.at(0), "cost", 4, 31) as Int<4, 31>, salt = bytesOf(args.at(1), "salt"), key = bytesOf(args.at(2), "key");
    if (salt.length === 0 || key.length === 0) E.throwRange("Nothing to hash");
    return args.at(3) === true ? withCarrier(Labour.Bcrypt, key, salt, [cost]) : buffer(bcrypt(cost, salt, key));
  });
  expose(b, "argon2", 10, (self, args) => {
    const lanes = integer(args.at(2), "parallelism", 1, 16777215), memory = integer(args.at(4), "memory", 0, 4294967295), passes = integer(args.at(5), "passes", 1, 4294967295);
    room(1024.0 * Math.max(memory, 8 * lanes));
    const out = hidden(args.at(3)), kind = integer(args.at(8), "type", Kind.D, Kind.Id) as Kind;
    const message = bytesOf(args.at(0), "message"), nonce = bytesOf(args.at(1), "nonce"), secret = bytesOf(args.at(6), "secret"), extra = bytesOf(args.at(7), "associatedData");
    if (args.at(9) === true) {
      return withCarrier(Labour.Argon2, message, secret, [out.length, kind, lanes, memory, passes], [copyOf(nonce), copyOf(extra)]);
    }
    argon2(kind, message, nonce, secret, extra, lanes, memory, passes, out);
    return buffer(declassify(out));
  });
  expose(b, "crc32", 2, (self, args) => crc32(bytesOf(args.at(0), "data"), integer(args.at(1), "value", 0, 4294967295)));
  expose(b, "adler32", 2, (self, args) => adler32(bytesOf(args.at(0), "data"), integer(args.at(1), "value", 0, 4294967295)));
}

class Ciphering extends Loose {
  constructor(readonly cipher: Cipher) {
    super(E.rootShape(null));
  }
}

function cipherIn(v: JS): Cipher {
  if (!(v instanceof Ciphering)) E.throwType("Not a cipher");
  return v.cipher;
}

function authenticated(v: JS): Authenticated {
  const c = cipherIn(v);
  if (!(c instanceof Authenticated)) E.throwType("Not a cipher that authenticates");
  return c;
}

function expectKey(key: Uint8Array, isAes: boolean): void {
  if (key.length !== 16 && key.length !== 24 && key.length !== (isAes ? 32 : 8)) E.throwRange("Invalid key length");
}

function newCipher(mode: Mode, isAes: boolean, decrypts: boolean, key: Uint8Array, iv: Uint8Array): Cipher {
  expectKey(key, isAes || mode > Mode.Cbc);
  if (mode === Mode.Gcm ? iv.length === 0 : iv.length !== (mode === Mode.Ecb ? 0 : isAes || mode > Mode.Cbc ? 16 : 8)) E.throwRange("Invalid initialization vector");
  if (mode === Mode.Cfb8) return new ByBytes(key, iv, decrypts);
  return mode === Mode.Gcm ? new Authenticated(key, iv, decrypts) : mode > Mode.Cbc ? new InStream(mode, key, iv, decrypts) : new InBlocks(isAes, key, iv, decrypts);
}

function newOldCipher(name: JS, decrypts: boolean, key: Uint8Array, iv: Uint8Array): Cipher {
  if (key.length === 0) E.throwRange("Invalid key length");
  if (name === "rc4") return new Rc4(key);
  if (iv.length !== 8) E.throwRange("Invalid initialization vector");
  if (name === "bf-cfb") return new FishInStream(key, iv, decrypts);
  const of = name === "rc2-cbc" || name === "rc2-40-cbc" ? new Rc2(key, name === "rc2-cbc" ? 16 : 5, decrypts) : new Fish(key, decrypts);
  return new InBlocks(false, key, iv.subarray(0, name === "bf-ecb" ? 0 : 8), decrypts, of);
}

function exposeCiphers(b: JSObject): void {
  expose(b, "newOldCipher", 4, (self, args) => {
    return new Ciphering(newOldCipher(args.at(0), args.at(1) === true, bytesOf(args.at(2), "key"), bytesOf(args.at(3), "iv")));
  });
  expose(b, "newCipher", 5, (self, args) => {
    const mode = integer(args.at(0), "mode", Mode.Ecb, Mode.Cfb8) as Mode;
    return new Ciphering(newCipher(mode, args.at(1) === true, args.at(2) === true, bytesOf(args.at(3), "key"), bytesOf(args.at(4), "iv")));
  });
  expose(b, "cipher", 2, (self, args) => {
    const c = cipherIn(args.at(0)), data = bytesOf(args.at(1), "data");
    const out = staleBytes(room(c instanceof InBlocks ? c.readyAfter(data.length) : data.length));
    const n = c.update(data, out);
    return buffer(n === out.length ? out : out.slice(0, n));
  });
  expose(b, "setPadding", 2, (self, args) => {
    const c = cipherIn(args.at(0));
    if (c instanceof InBlocks) c.pads = args.at(1) === true;
    return undefined;
  });
  expose(b, "lastBlock", 1, (self, args) => {
    const c = cipherIn(args.at(0));
    if (!(c instanceof InBlocks) || (!c.pads && c.count === 0)) return buffer(new Uint8Array(0));
    if (!c.pads && c.count < c.size) return "DATA_NOT_MULTIPLE_OF_BLOCK_LENGTH";
    if (c.decrypts && c.count !== c.size) return "WRONG_FINAL_BLOCK_LENGTH";
    const out = new Uint8Array(16);
    const n = c.finish(out);
    return n < 0 ? "BAD_DECRYPT" : buffer(out.slice(0, n));
  });
  expose(b, "authenticate", 2, (self, args) => void authenticated(args.at(0)).gcm.authenticate(bytesOf(args.at(1), "buffer")));
  expose(b, "tag", 1, (self, args) => buffer(declassify(authenticated(args.at(0)).gcm.finish()).slice()));
  expose(b, "hasTag", 2, (self, args) => {
    const given = bytesOf(args.at(1), "tag");
    return given.length > 0 && declassify(isSame(authenticated(args.at(0)).gcm.finish().subarray(0, given.length), given));
  });
  expose(b, "seal", 7, (self, args) => {
    const how = integer(args.at(0), "how", Sealing.Cbc, Sealing.ChaCha) as Sealing, opens = args.at(1) === true, tag = integer(args.at(6), "tagLength", 0, 16);
    const key = bytesOf(args.at(2), "key"), iv = bytesOf(args.at(3), "iv"), extra = bytesOf(args.at(4), "additionalData"), data = bytesOf(args.at(5), "data");
    expectKey(key, true);
    if (how === Sealing.Cbc ? iv.length !== 16 : how === Sealing.Gcm ? iv.length === 0 : key.length !== 32 || iv.length !== 12 || tag !== 16) return null;
    room(data.length + 16);
    if (data.length <= (how === Sealing.Cbc && !opens ? 32768 : 262144)) return buffer(sealed(how, opens, key, iv, extra, data, tag));
    return withCarrier(Labour.Seal, key, data, [how, opens ? 1 : 0, tag], [iv.slice(), copyOf(extra)]);
  });
  expose(b, "wrap", 3, (self, args) => {
    const key = bytesOf(args.at(0), "key"), data = bytesOf(args.at(1), "data");
    expectKey(key, true);
    if (data.length % 8 !== 0 || data.length < (args.at(2) === true ? 16 : 24)) return null;
    if (args.at(2) === true) return buffer(wrap(key, data));
    const out = unwrap(key, data);
    return out === null ? null : buffer(declassify(out));
  });
}

/** Odd, and without zeros before it. */
function expectModulus(n: Uint8Array, least: int): void {
  if (n.length === 0 || n[0] === 0 || (n[n.length - 1] & 1) === 0 || bitsOf(n) < least || n.length > 4096) E.throwRange("Invalid modulus");
}

const shortcuts = new Shortcuts();

function randomBelow(range: Int<1, 4294967295>): int {
  for (const limit = 2 ** 48 - (2 ** 48 % range); ; ) {
    const n = randomNumber();
    if (n < limit) return n % range;
  }
}

function hasten(natives: JSObject): void {
  shortcuts.add(natives, "randomInt", (self, args) => {
    const least = args.length === 1 ? 0 : args.at(0), above = args.at(args.length === 1 ? 0 : 1);
    if (args.length > 2 || !heldAsInt32(least) || !heldAsInt32(above) || above <= least) return shortcuts.slowly("randomInt", self, args);
    return least + randomBelow(above - least);
  });
  shortcuts.add(natives, "randomUUID", (self, args) => (args.at(0) === undefined ? uuid(4) : shortcuts.slowly("randomUUID", self, args)));
  shortcuts.add(natives, "timingSafeEqual", (self, args) => {
    const a = args.at(0), b = args.at(1);
    if (!(a instanceof E.Uint8Elements && b instanceof E.Uint8Elements) || a.length !== b.length) return shortcuts.slowly("timingSafeEqual", self, args);
    return declassify(isSame(a.bytes(), b.bytes()));
  });
}

export function exposeCrypto(b: JSObject): void {
  expose(b, "hastenCrypto", 1, (self, args) => void hasten(E.toObject(args.at(0))));
  expose(b, "textOfUuid", 1, (self, args) => textOfUuid(bytesOf(args.at(0), "bytes")));
  expose(b, "orderedUuid", 2, (self, args) => orderedUuid(integer(args.at(0), "time", 0, 2 ** 48 - 1), integer(args.at(1), "count", 0, 4095)));
  exposeDigests(b);
  exposeCiphers(b);
  expose(b, "fillRandomly", 1, (self, args) => {
    fillByChance(bytesOf(args.at(0), "buffer"));
    return args.at(0);
  });
  expose(b, "randomLater", 1, (self, args) => {
    const bytes = staleBytes(room(integer(args.at(0), "size", 0, MOST)));
    if (bytes.length > 131072) return elsewhere(Labour.Random, [], [bytes]);
    fillByChance(bytes);
    return buffer(bytes);
  });
  expose(b, "writeToLive", 3, (self, args) => {
    const to = args.at(0), at = integer(args.at(1), "offset", 0, E.MAX_BYTE_LENGTH), bytes = bytesOf(args.at(2), "bytes");
    const moved = to instanceof E.BufferView || to instanceof E.BufferObject ? to.block.latest() : E.NO_BLOCK;
    const isInView = to instanceof E.BufferView && to.block === moved;
    const live = (isInView ? bytesOf(to, "buf") : moved.contents().subarray(to instanceof E.BufferView ? to.offset : 0)).subarray(at);
    live.set(bytes.subarray(0, live.length));
    return live.length > 0;
  });
  expose(b, "randomNumber", 0, () => randomNumber());
  expose(b, "uuid", 1, (self, args) => uuid(args.at(0) === 7 ? 7 : 4, args.at(1) === true));
  expose(b, "isSame", 2, (self, args) => declassify(isSame(bytesOf(args.at(0), "buf1"), bytesOf(args.at(1), "buf2"))));
  expose(b, "power", 4, (self, args) => {
    const base = bytesOf(args.at(0), "base"), exponent = bytesOf(args.at(1), "exponent"), modulus = bytesOf(args.at(2), "modulus");
    expectModulus(modulus, 2);
    if (base.length > modulus.length) E.throwRange("Invalid base");
    if (args.at(3) === true) return withSecret(Labour.Power, exponent, [], [base.slice(), modulus.slice()]);
    return buffer(declassify(power(base, conceal(exponent), modulus, bitsOf(modulus))));
  });
  expose(b, "isPrime", 3, (self, args) => {
    const n = bytesOf(args.at(0), "candidate"), checks = integer(args.at(1), "checks", 0, MOST);
    expectModulus(n, 65);
    return args.at(2) === true ? elsewhere(Labour.IsPrime, [checks], [n.slice()], isSo) : isProbablyPrime(n, bitsOf(n), checks);
  });
  expose(b, "newPrime", 2, (self, args) => {
    const size = integer(args.at(0), "size", 65, 32768);
    return args.at(1) === true ? elsewhere(Labour.NewPrime, [size], []) : buffer(declassify(randomPrime(size)));
  });
}
