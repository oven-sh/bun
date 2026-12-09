"use dough";
// RFC 8017.
import { declassify, fillRandomly, mask32, opaque, subBorrow, wrapU64 } from "dough";
import { concat, fromHex, isEqual, isSame, putBig32 } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Digest, Hash, digestOf, sizeOf } from "./hash.ts";
import { Ring, addTo, product, putWords, reduceOnce, wordsOf } from "./ring.ts";
import type { Row } from "./table.ts";
import { wordAt } from "./words.ts";

/** Of a number without zeros before it. */
export function bitsOf(n: Uint8Array): int {
  return n.length === 0 ? 0 : n.length * 8 - Math.clz32(n[0]) + 24;
}

function isBelow(a: Uint8Array, b: Uint8Array): boolean {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

/** What comes before the digest in a DigestInfo. */
function prefixFor(how: Digest): Uint8Array {
  if (how === Digest.Md5) return fromHex("3020300c06082a864886f70d020505000410");
  if (how === Digest.Sha1) return fromHex("3021300906052b0e03021a05000414");
  if (how === Digest.Md5Sha1) return new Uint8Array(0);
  if (how === Digest.Ripemd160) return fromHex("3021300906052b2403020105000414");
  const prefix = fromHex("3000300d060960864801650304020005000400");
  prefix[1] = 17 + sizeOf(how);
  prefix[14] = [4, 1, 2, 3, 5, 6, 7, 8, 9, 10][how - Digest.Sha224];
  prefix[18] = sizeOf(how);
  return prefix;
}

/** Null if there is no room. */
function padded(how: Digest, digest: Uint8Array, size: int): Uint8Array | null {
  return digest.length !== sizeOf(how) ? null : filledUp(concat(prefixFor(how), digest), size);
}

function filledUp(info: Uint8Array, size: int): Uint8Array | null {
  if (size < info.length + 11) return null;
  const block = new Uint8Array(size);
  block.fill(255, 2, size - info.length - 1);
  block[1] = 1;
  block.set(info, size - info.length);
  return block;
}

/** MGF1 */
function maskWith(how: Digest, seed: In, data: Hidden): void {
  const counter = new Uint8Array(4);
  for (let at = 0, i = 0; at < data.length; i++) {
    const h = new Hash(how);
    h.update(seed);
    putBig32(counter, 0, i);
    h.update(counter);
    const mask = h.finish();
    for (let k = 0; k < mask.length && at < data.length; k++, at++) data[at] ^= mask[k];
  }
}

function salted(how: Digest, digest: Uint8Array, salt: In): Uint8Array {
  const h = new Hash(how);
  h.update(new Uint8Array(8));
  h.update(digest);
  h.update(salt);
  return declassify(h.finish()).slice();
}

export const ANY_SALT = -2;

export class RsaPublicKey {
  readonly bits: int;
  private ring: Ring | null = null;
  private readonly exponent: u64;

  private constructor(
    readonly n: Uint8Array,
    readonly e: Uint8Array,
  ) {
    this.bits = bitsOf(this.n);
    this.exponent = wordAt(this.e, this.e.length - 8);
  }

  /** Of numbers without zeros before them. */
  static of(n: Uint8Array, e: Uint8Array): RsaPublicKey | null {
    const bits = bitsOf(n);
    if (bits < 512 || bits > 16384 || (n[n.length - 1] & 1) === 0 || bitsOf(e) < 2 || bitsOf(e) > 33 || (e[e.length - 1] & 1) === 0) return null;
    return new RsaPublicKey(n.slice(), e.slice());
  }

  /** `input` is as long as n, and less. */
  apply(input: In): Hidden {
    const ring = (this.ring ??= new Ring(this.n, this.bits, true));
    const words = wordsOf(input, ring.words), base = ring.enter(words);
    const result = base.slice();
    ring.raise(result, base, wrapU64(this.exponent - 1n));
    const out: Hidden = new Uint8Array(this.n.length);
    putWords(ring.leave(result, ring.part(words, 0)), out);
    return out;
  }

  fits(input: Uint8Array): boolean {
    return input.length === this.n.length && isBelow(input, this.n);
  }

  verify(how: Digest, digest: Uint8Array, signature: Uint8Array): boolean {
    const expected = padded(how, digest, this.n.length);
    return expected !== null && this.fits(signature) && isEqual(declassify(this.apply(signature)), expected);
  }

  verifyPss(how: Digest, maskHow: Digest, saltLength: int, digest: Uint8Array, signature: Uint8Array): boolean {
    if (!this.fits(signature) || digest.length !== sizeOf(how)) return false;
    const all = this.apply(signature);
    const spare = (8 - ((this.bits - 1) & 7)) & 7;
    if (spare === 0 && declassify(all[0]) !== 0) return false;
    const block = all.subarray(spare === 0 ? 1 : 0);
    const end = block.length - digest.length - 1;
    if (end < 1 || declassify(block[block.length - 1]) !== 0xbc || declassify(block[0]) >> (8 - spare) !== 0) return false;
    const h = declassify(block).slice(end, block.length - 1);
    maskWith(maskHow, h, block.subarray(0, end));
    block[0] &= 255 >> spare;
    const data = declassify(block).subarray(0, end);
    let at = 0;
    while (at < end - 1 && data[at] === 0) at++;
    if (data[at] !== 1 || (saltLength !== ANY_SALT && end - at - 1 !== saltLength)) return false;
    return isEqual(salted(how, digest, data.subarray(at + 1)), h);
  }

  /** What was signed without a digest, or null. */
  recover(signature: Uint8Array): Uint8Array | null {
    const block = declassify(this.apply(signature));
    const end = block.indexOf(0, 1);
    return block[0] === 0 && block[1] === 1 && end >= 10 && block.subarray(2, end).every(b => b === 255) ? block.slice(end + 1) : null;
  }

  /** Null if it is too long. */
  encryptPkcs1(message: In): Uint8Array | null {
    const block: Hidden = new Uint8Array(this.n.length);
    const end = block.length - message.length - 1;
    if (end < 10) return null;
    fillRandomly(block.subarray(2, end));
    for (let i = 2; i < end; i++) while (declassify(block[i] === 0)) fillRandomly(block.subarray(i, i + 1));
    block[1] = 2;
    block.set(message, end + 1);
    return declassify(this.apply(block));
  }

  /** Null if it is too long. */
  encryptOaep(how: Digest, maskHow: Digest, label: Uint8Array, message: In): Uint8Array | null {
    const size = sizeOf(how);
    const block: Hidden = new Uint8Array(this.n.length);
    if (message.length > block.length - 2 * size - 2) return null;
    fillRandomly(block.subarray(1, 1 + size));
    block.set(digestOf(how, label), 1 + size);
    block[block.length - message.length - 1] = 1;
    block.set(message, block.length - message.length);
    maskWith(maskHow, block.subarray(1, 1 + size), block.subarray(1 + size));
    maskWith(maskHow, block.subarray(1 + size), block.subarray(1, 1 + size));
    return declassify(this.apply(block));
  }
}

class Halves {
  readonly p: Ring;
  readonly q: Ring;
  readonly dp: Row;
  readonly dq: Row;
  readonly inverse: Row;

  constructor(parts: In, bits: int) {
    const size = (bits + 7) >> 3, part = (i: int): View<In> => parts.subarray(i * size, (i + 1) * size);
    this.p = new Ring(part(0), bits);
    this.q = new Ring(part(1), bits);
    this.dp = wordsOf(part(2), this.p.words);
    this.dq = wordsOf(part(3), this.p.words);
    this.inverse = this.p.enter(this.p.leave(this.p.enter(wordsOf(part(4), this.p.words))));
  }
}

export class RsaPrivateKey {
  private halves: Halves | null = null;

  private constructor(
    readonly publicKey: RsaPublicKey,
    private readonly parts: Hidden,
  ) {}

  /** The primes have half as many bits as n each. A key that is wrong in another way signs nothing. */
  static of(publicKey: RsaPublicKey, p: In, q: In, dp: In, dq: In, inverse: In): RsaPrivateKey | null {
    const size = ((publicKey.bits >> 1) + 7) >> 3;
    if ((publicKey.bits & 1) !== 0 || p.length !== size || q.length !== size || dp.length > size || dq.length > size || inverse.length > size) return null;
    const shift = ((publicKey.bits >> 1) - 1) & 7;
    if (declassify(((p[0] >> shift) ^ 1) | ((q[0] >> shift) ^ 1) | ((p[size - 1] & q[size - 1] & 1) ^ 1)) !== 0) return null;
    const n: Hidden = new Uint8Array(publicKey.n.length);
    putWords(product(wordsOf(p, (size + 7) >> 3), wordsOf(q, (size + 7) >> 3)), n);
    if (!declassify(isSame(n, publicKey.n))) return null;
    const parts: Hidden = new Uint8Array(5 * size);
    parts.set(p);
    parts.set(q, size);
    parts.set(dp, 3 * size - dp.length);
    parts.set(dq, 4 * size - dq.length);
    parts.set(inverse, 5 * size - inverse.length);
    return new RsaPrivateKey(publicKey, parts);
  }

  /** Null if it does not fit, or if the result is wrong, which would give the key away. */
  apply(input: Uint8Array): Hidden | null {
    if (!this.publicKey.fits(input)) return null;
    const { p, q, dp, dq, inverse } = (this.halves ??= new Halves(this.parts, this.publicKey.bits >> 1));
    const n = p.words;
    const c = wordsOf(input, 2 * n);
    const h = p.leave(p.power(p.enter(c), dp));
    const result: Row = new BigUint64Array(2 * n);
    result.set(q.leave(q.power(q.enter(c), dq)));
    const other = result.slice(0, n);
    reduceOnce(other, 0n, p.plain);
    let borrow: u64 = 0n;
    for (let i = 0; i < n; i++) [h[i], borrow] = subBorrow(h[i], other[i], borrow);
    addTo(h, p.plain, opaque(wrapU64(0n - borrow)));
    const factor = p.enter(h);
    p.times(factor, factor, inverse);
    addTo(result, product(p.leave(factor), q.plain), 0xffffffffffffffffn);
    const out: Hidden = new Uint8Array(input.length);
    putWords(result, out);
    return declassify(isSame(this.publicKey.apply(out), input)) ? out : null;
  }

  private signed(block: Uint8Array): Uint8Array | null {
    const signature = this.apply(block);
    return signature === null ? null : declassify(signature);
  }

  sign(how: Digest, digest: Uint8Array): Uint8Array | null {
    const block = padded(how, digest, this.publicKey.n.length);
    return block === null ? null : this.signed(block);
  }

  signPlainly(message: Uint8Array): Uint8Array | null {
    const block = filledUp(message, this.publicKey.n.length);
    return block === null ? null : this.signed(block);
  }

  /** The most that there is room for. */
  mostSalt(how: Digest): int {
    return ((this.publicKey.bits + 6) >> 3) - sizeOf(how) - 2;
  }

  signPss(how: Digest, maskHow: Digest, saltLength: int, digest: Uint8Array): Uint8Array | null {
    if (saltLength < 0 || saltLength > this.mostSalt(how) || digest.length !== sizeOf(how)) return null;
    const all: Hidden = new Uint8Array(this.publicKey.n.length);
    const spare = (8 - ((this.publicKey.bits - 1) & 7)) & 7;
    const block = all.subarray(spare === 0 ? 1 : 0);
    const end = block.length - digest.length - 1;
    fillRandomly(block.subarray(end - saltLength, end));
    block[end - saltLength - 1] = 1;
    const h = salted(how, digest, block.subarray(end - saltLength, end));
    maskWith(maskHow, h, block.subarray(0, end));
    block[0] &= 255 >> spare;
    block.set(h, end);
    block[block.length - 1] = 0xbc;
    return this.signed(declassify(all));
  }

  /** Replaces `message` by what was encrypted, if that is as long and has the same two first bytes. It does not show whether it has. */
  decryptOver(input: Uint8Array, message: Hidden): void {
    const block = input.length < message.length + 11 ? null : this.apply(input);
    if (block === null) return;
    const start = block.length - message.length;
    let wrong = block[0] | (block[1] ^ 2) | block[start - 1] | (block[start] ^ message[0]) | (block[start + 1] ^ message[1]);
    for (let i = 2; i < start - 1; i++) wrong |= mask32(block[i] === 0);
    const isRight = mask32(wrong === 0);
    for (let i = 0; i < message.length; i++) message[i] ^= (message[i] ^ block[start + i]) & isRight;
  }

  /** It does not show what was wrong. */
  decryptOaep(how: Digest, maskHow: Digest, label: Uint8Array, input: Uint8Array): Hidden | null {
    const size = sizeOf(how);
    const block = input.length < 2 * size + 2 ? null : this.apply(input);
    if (block === null) return null;
    maskWith(maskHow, block.subarray(1 + size), block.subarray(1, 1 + size));
    maskWith(maskHow, block.subarray(1, 1 + size), block.subarray(1 + size));
    let wrong = block[0] | ~mask32(isSame(block.subarray(1 + size, 1 + 2 * size), digestOf(how, label)));
    let looking = -1;
    let start = 0;
    for (let i = 1 + 2 * size; i < block.length; i++) {
      const isOne = mask32(block[i] === 1);
      start |= looking & isOne & (i + 1);
      wrong |= looking & ~isOne & block[i];
      looking &= ~isOne;
    }
    return declassify((wrong | looking) === 0) ? block.slice(declassify(start)) : null;
  }
}
