"use dough";
"use on demand";
// Digests, HMAC (RFC 2104), HKDF (RFC 5869) and PBKDF2 (RFC 8018).
import { check, declassify, load, load32, load64, mask32, simd128, store, store32, store64, u64, xor } from "dough";
import { blake2bBlock, blake2sBlock } from "./blake2.ts";
import { big32, big64, fromHex, putBig32, putBig64 } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { absorb } from "./keccak.ts";
import { md4Blocks, md5Blocks, ripemdBlocks, sha1Blocks } from "./sha1.ts";
import { SQUARE_ROOTS, sha256Blocks, sha512Blocks } from "./sha2.ts";

export const enum Digest {
  Md4,
  Md5,
  Ripemd160,
  Md5Sha1,
  Sha1,
  Sha224,
  Sha256,
  Sha384,
  Sha512,
  Sha512_224,
  Sha512_256,
  Sha3_224,
  Sha3_256,
  Sha3_384,
  Sha3_512,
  Shake128,
  Shake256,
  Blake2s256,
  Blake2b256,
  Blake2b512,
}

const SIZES = new Uint8Array([16, 16, 20, 36, 20, 28, 32, 48, 64, 28, 32, 28, 32, 48, 64, 16, 32, 32, 32, 64]);

export function sizeOf(how: Digest): Int<16, 64> {
  return SIZES[how];
}

function isSponge(how: Digest): boolean {
  return how >= Digest.Sha3_224 && how <= Digest.Shake256;
}

export function blockOf(how: Digest): Int<64, 168> {
  return how < Digest.Sha384 || how === Digest.Blake2s256 ? 64 : isSponge(how) ? 200 - 2 * sizeOf(how) : 128;
}

function blocks(how: Digest, state: Hidden, data: In): void {
  if (how >= Digest.Sha384) sha512Blocks(state, data);
  else if (how >= Digest.Sha224) sha256Blocks(state, data);
  else if (how === Digest.Sha1) sha1Blocks(state, data);
  else if (how === Digest.Md5) md5Blocks(state, data);
  else if (how === Digest.Md4) md4Blocks(state, data);
  else if (how === Digest.Ripemd160) ripemdBlocks(state, data);
  else md5Blocks(state, data), sha1Blocks(state.subarray(16), data);
}

function putWords(how: Digest, state: Hidden, out: Hidden): void {
  check(state.length >= 64 && out.length >= 64);
  if (how >= Digest.Sha384) for (let i = 0; i < 64; i += 8) putBig64(out, i, load64(state, i));
  else if (how < Digest.Sha1) out.set(state.subarray(0, 20));
  else for (let i = 0; i < sizeOf(how); i += 4) putBig32(out, i, load32(state, i));
  if (how === Digest.Md5Sha1) for (let i = 16; i < 36; i += 4) putBig32(out, i, load32(state, i));
}

const STARTS = new Uint8Array(SIZES.length * 64);
const PENDING = 144;

export class Hash implements Value {
  /** The state, room for its function, and what does not fill a block yet. A sponge has only its state. */
  private readonly memory: Hidden = new Uint8Array(PENDING + 128);
  private length: int = 0;

  constructor(readonly how: Digest) {
    this.memory.set(STARTS.subarray(how * 64, how * 64 + 64));
  }

  /** Only so many bytes of its digest count. */
  static blake2b(size: Int<0, 64>): Hash {
    const h = new Hash(Digest.Blake2b512);
    h.memory[0] ^= 64 ^ size;
    return h;
  }

  assign(other: Hash): void {
    check(this.how === other.how);
    this.length = other.length;
    if (this.how >= Digest.Sha3_224) return this.memory.set(other.memory);
    this.memory.set(other.memory.subarray(0, 64));
    this.memory.set(other.memory.subarray(PENDING, PENDING + (other.length & 127)), PENDING);
  }

  copy(): Hash {
    const h = new Hash(this.how);
    h.assign(this);
    return h;
  }

  private soak(data: In): void {
    const rate = blockOf(this.how);
    const pending = this.length % rate;
    const head = Math.min(pending > 0 ? rate - pending : 0, data.length);
    const tail = data.length - ((data.length - head) % rate);
    this.length += data.length;
    for (let i = 0; i < head; i++) this.memory[pending + i] ^= data[i];
    if (pending + head === rate) absorb(this.memory, data.subarray(0, 0), rate);
    if (tail > head) absorb(this.memory, data.subarray(head, tail), rate);
    for (let i = tail; i < data.length; i++) this.memory[i - tail] ^= data[i];
  }

  private blake(block: In, isLast: boolean): void {
    if (this.how === Digest.Blake2s256) blake2sBlock(this.memory, block, this.length, isLast);
    else blake2bBlock(this.memory, block, this.length, isLast);
  }

  /** A block has to wait until it is known whether it is the last. */
  private holdBack(data: In): void {
    const block = blockOf(this.how);
    const room = -this.length & (block - 1);
    this.memory.set(data.subarray(0, room), PENDING + block - room);
    this.length += Math.min(room, data.length);
    if (data.length <= room) return;
    if (this.length > 0) this.blake(this.memory.subarray(PENDING), false);
    let at = room;
    for (; at + block < data.length; at += block) {
      this.length += block;
      this.blake(data.subarray(at), false);
    }
    this.memory.set(data.subarray(at), PENDING);
    this.length += data.length - at;
  }

  update(data: In): void {
    if (this.how >= Digest.Sha3_224) return isSponge(this.how) ? this.soak(data) : this.holdBack(data);
    const block = blockOf(this.how);
    const pending = this.length & (block - 1);
    let rest = data;
    this.length += data.length;
    if (pending > 0) {
      this.memory.set(rest.subarray(0, block - pending), PENDING + pending);
      if (rest.length < block - pending) return;
      blocks(this.how, this.memory, this.memory.subarray(PENDING, PENDING + block));
      rest = rest.subarray(block - pending);
    }
    if (rest.length >= block) blocks(this.how, this.memory, rest);
    this.memory.set(rest.subarray(rest.length - (rest.length & (block - 1))), PENDING);
  }

  /** How many bytes it takes until it can go on with `sha512InFour` */
  get outOfStep(): int {
    return this.how === Digest.Sha512 || this.how === Digest.Sha384 ? -this.length & 127 : 1 << 30;
  }

  /** For `sha512InFour` */
  putAmong(states: Hidden, lane: int): void {
    for (let i = 0; i < 8; i++) store64(states, i * 32 + lane * 8, load64(this.memory, i * 8));
  }

  takeFrom(states: Hidden, lane: int, count: int): void {
    for (let i = 0; i < 8; i++) store64(this.memory, i * 8, load64(states, i * 32 + lane * 8));
    this.length += count;
  }

  /** The digest, until it is used again. It has to be assigned first. */
  finish(): View<Hidden> {
    const block = blockOf(this.how);
    if (this.how >= Digest.Sha3_224) {
      if (isSponge(this.how)) {
        this.memory[this.length % block] ^= this.how >= Digest.Shake128 ? 31 : 6;
        this.memory[block - 1] ^= 128;
        absorb(this.memory, this.memory.subarray(0, 0), block);
      } else {
        this.memory.fill(0, PENDING + (this.length === 0 ? 0 : ((this.length - 1) & (block - 1)) + 1));
        this.blake(this.memory.subarray(PENDING), true);
      }
      return this.memory.subarray(0, sizeOf(this.how));
    }
    const last = this.memory.subarray(PENDING, PENDING + block);
    const pending = this.length & (block - 1);
    last.fill(0, pending);
    last[pending] = 128;
    if (pending >= block - (block >> 3)) {
      blocks(this.how, this.memory, last);
      last.fill(0);
    }
    if (this.how < Digest.Sha1) store64(last, block - 8, u64(this.length) * 8n);
    else putBig64(last, block - 8, u64(this.length) * 8n);
    blocks(this.how === Digest.Md5Sha1 ? Digest.Md5 : this.how, this.memory, last);
    if (this.how === Digest.Md5Sha1) putBig64(last, 56, u64(this.length) * 8n), sha1Blocks(this.memory.subarray(16), last);
    putWords(this.how, this.memory, last);
    return last.subarray(0, sizeOf(this.how));
  }

  /** In place of `update` with the first `count` bytes of `data` and `finish`, for SHA-1 and SHA-256, and less than 2^28 bytes in all. */
  finishWith(data: In, count: Secret<u16>): View<Hidden> {
    const pending = this.length & 63;
    const all: Hidden = new Uint8Array((pending + data.length + 72) & -64), state: Hidden = new Uint8Array(64);
    const end = (pending + count) | 0, bits = (((this.length & 0xfffffff) + count) << 3) >>> 0;
    all.set(this.memory.subarray(PENDING, PENDING + pending));
    all.set(data, pending);
    for (let i = pending; i < all.length; i++) all[i] = (all[i] & mask32(i < end)) | (128 & mask32(i === end));
    for (let at = 0; at < all.length; at += 64) {
      const isLast = mask32(at === (((end + 8) | 0) & -64));
      putBig32(all, at + 60, (big32(all, at + 60) | (bits & isLast)) >>> 0);
      blocks(this.how, this.memory, all.subarray(at, at + 64));
      for (let i = 0; i < 32; i += 4) store32(state, i, (load32(state, i) | (load32(this.memory, i) & isLast)) >>> 0);
    }
    putWords(this.how, state, this.memory.subarray(PENDING));
    return this.memory.subarray(PENDING, PENDING + sizeOf(this.how));
  }

  /** In place of `finish`, for SHAKE: as much as is wanted. */
  squeeze(out: Hidden): void {
    const rate = blockOf(this.how);
    this.finish();
    for (let at = 0; at < out.length; at += rate) {
      if (at > 0) absorb(this.memory, this.memory.subarray(0, 0), rate);
      out.set(this.memory.subarray(0, Math.min(rate, out.length - at)), at);
    }
  }

  /** After `finish`: with what the digest leaves out. */
  whole(): View<Hidden> {
    return this.memory.subarray(PENDING, PENDING + 64);
  }

  /** Goes on from `start`, which has had one block, with the digest that is at the beginning of `padded`, and replaces that. */
  again(start: Hash, padded: Hidden): void {
    this.memory.set(start.memory.subarray(0, 64));
    blocks(this.how, this.memory, padded);
    const last = this.memory.subarray(PENDING);
    putWords(this.how, this.memory, last);
    padded.set(last.subarray(0, sizeOf(this.how)));
  }
}

for (let i = 0; i < 8; i++) {
  if (i < 5) store32(STARTS, i * 4, [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0][i]);
  store32(STARTS, Digest.Sha224 * 64 + i * 4, big32(SQUARE_ROOTS, 68 + i * 8));
  store32(STARTS, Digest.Sha256 * 64 + i * 4, big32(SQUARE_ROOTS, i * 8));
  store64(STARTS, Digest.Sha384 * 64 + i * 8, big64(SQUARE_ROOTS, 64 + i * 8));
  store64(STARTS, Digest.Sha512 * 64 + i * 8, big64(SQUARE_ROOTS, i * 8));
}
for (const how of [Digest.Md5, Digest.Ripemd160, Digest.Md5Sha1, Digest.Sha1]) STARTS.copyWithin(how * 64, 0, 20);
STARTS.copyWithin(Digest.Md5Sha1 * 64 + 16, 0, 20);
for (const how of [Digest.Blake2s256, Digest.Blake2b256, Digest.Blake2b512]) {
  const like = how === Digest.Blake2s256 ? Digest.Sha256 : Digest.Sha512;
  STARTS.copyWithin(how * 64, like * 64, like * 64 + 64);
  store32(STARTS, how * 64, (load32(STARTS, how * 64) ^ 0x01010000 ^ sizeOf(how)) >>> 0);
}
for (const how of [Digest.Sha512_224, Digest.Sha512_256]) {
  for (let i = 0; i < 64; i++) STARTS[how * 64 + i] = STARTS[Digest.Sha512 * 64 + i] ^ 0xa5;
  const h = new Hash(how);
  h.update(fromHex(how === Digest.Sha512_224 ? "5348412d3531322f323234" : "5348412d3531322f323536"));
  h.finish();
  for (let i = 0; i < 64; i += 8) store64(STARTS, how * 64 + i, big64(declassify(h.whole()), i));
}

/** Of what is public. */
export function digestOf(how: Digest, data: Uint8Array): Uint8Array {
  const h = new Hash(how);
  h.update(data);
  return declassify(h.finish()).slice();
}

export class Hmac implements Value {
  private readonly inner: Hash;
  private readonly outer: Hash;

  /** Without a key it is only good for `assign`. */
  constructor(how: Digest, key: In | null) {
    this.inner = new Hash(how);
    this.outer = new Hash(how);
    if (key === null) return;
    const padded: Hidden = new Uint8Array(blockOf(how));
    if (key.length <= padded.length) {
      padded.set(key);
    } else {
      const h = new Hash(how);
      h.update(key);
      padded.set(h.finish());
    }
    for (let i = 0; i < padded.length; i++) padded[i] ^= 0x36;
    this.inner.update(padded);
    for (let i = 0; i < padded.length; i++) padded[i] ^= 0x36 ^ 0x5c;
    this.outer.update(padded);
  }

  copy(): Hmac {
    const mac = new Hmac(this.inner.how, null);
    mac.assign(this);
    return mac;
  }

  assign(other: Hmac): void {
    this.inner.assign(other.inner);
    this.outer.assign(other.outer);
  }

  update(data: In): void {
    this.inner.update(data);
  }

  finish(): View<Hidden> {
    this.outer.update(this.inner.finish());
    return this.outer.finish();
  }

  finishWith(data: In, count: Secret<u16>): View<Hidden> {
    this.outer.update(this.inner.finishWith(data, count));
    return this.outer.finish();
  }

  private stretchPlainly(h: Hash, last: Hidden, count: int, sum: Hidden): void {
    sum.set(last);
    for (let i = 1; i < count; i++) {
      for (const isInner of [true, false]) {
        h.assign(isInner ? this.inner : this.outer);
        h.update(last);
        last.set(h.finish());
      }
      for (let k = 0; k < last.length; k++) sum[k] ^= last[k];
    }
  }

  /** The sum of `first` and of what follows from it, `count` in all. It has had nothing but its key. */
  stretch(first: In, count: int, sum: Hidden): void {
    const how = this.inner.how;
    const h = new Hash(how);
    const padded: Hidden = new Uint8Array(blockOf(how));
    padded.set(first);
    if (how >= Digest.Sha3_224 || how === Digest.Md5Sha1) return this.stretchPlainly(h, padded.subarray(0, first.length), count, sum);
    padded[first.length] = 128;
    if (how < Digest.Sha1) store32(padded, 56, (64 + first.length) * 8);
    else putBig32(padded, padded.length - 4, (padded.length + first.length) * 8);
    check(sum.length >= 64 && padded.length >= 64);
    sum.set(padded.subarray(0, 64));
    for (let i = 1; i < count; i++) {
      h.again(this.inner, padded);
      h.again(this.outer, padded);
      for (const at of [0, 16, 32, 48]) store(sum, at, xor(load(simd128(), sum, at), load(simd128(), padded, at)));
    }
  }
}

export function hkdfExtract(how: Digest, salt: In, material: In): Hidden {
  const mac = new Hmac(how, salt);
  mac.update(material);
  return mac.finish().slice();
}

/** `out` has at most 255 times the size of a digest. */
export function hkdfExpand(how: Digest, key: In, info: In, out: Hidden): void {
  expandWith(how, new Hmac(how, key), info, out);
}

export function expandWith(how: Digest, keyed: Hmac, info: In, out: Hidden): void {
  const mac = new Hmac(how, null);
  const size = sizeOf(how);
  const counter = new Uint8Array(1);
  for (let at = 0; at < out.length; at += size) {
    mac.assign(keyed);
    if (at > 0) mac.update(out.subarray(at - size, at));
    mac.update(info);
    counter[0]++;
    mac.update(counter);
    out.set(mac.finish().subarray(0, out.length - at), at);
  }
}

export function pbkdf2(how: Digest, password: In, salt: In, count: int, out: Hidden): void {
  const keyed = new Hmac(how, password);
  const mac = new Hmac(how, null);
  const size = sizeOf(how);
  const counter = new Uint8Array(4);
  const sum: Hidden = new Uint8Array(64);
  for (let at = 0, i = 1; at < out.length; at += size, i++) {
    mac.assign(keyed);
    mac.update(salt);
    putBig32(counter, 0, i);
    mac.update(counter);
    keyed.stretch(mac.finish(), count, sum);
    out.set(sum.subarray(0, Math.min(size, out.length - at)), at);
  }
}
