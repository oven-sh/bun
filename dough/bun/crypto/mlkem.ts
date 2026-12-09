"use dough";
// ML-KEM-768 and ML-KEM-1024 (FIPS 203).
import { add, and, andNot, as16, as32, as64, as8, at128, check, declassify, evenBlocks, gtSigned, int, load, load32, mask32, mul, mulAdd16, mulHigh16, oddBlocks, opaque, or } from "dough";
import { pack16, rotl32s, shl, shr, shrSigned, shuffle, splat16, splat32, splat64, store, store32, sub, topBits, u16x8, u64, u8x16, widenHigh8, widenLow8 } from "dough";
import { widest, wrapU64, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { squeeze16 } from "../simd/squeeze.ts";
import { isSame } from "./bytes.ts";
import type { Hidden, In } from "./bytes.ts";
import { Digest, Hash, digestOf } from "./hash.ts";
import { shakeEach } from "./keccak.ts";
import { fastest } from "./words.ts";

const Q = 3329;
/** A polynomial has 256 coefficients of two bytes. */
const SIZE = 512;

/** For each of the 7 steps there, of those back, and two for products: 128 factors, and then 2^16 times each, divided by q. */
let factors = new Uint16Array(0);

function fillFactors(): void {
  const powers = new Uint16Array(256), all = new Uint16Array(16 * 256);
  for (let i = 0, x = 1; i < 256; i++, x = (x * 17) % Q) powers[i] = x;
  const reversed = (i: int): int => [0, 1, 2, 3, 4, 5, 6].reduce((r: int, bit) => (r << 1) | ((i >> bit) & 1), 0);
  for (let row = 0; row < 16; row++) {
    const step = row % 7;
    for (let j = 0; j < 128; j++) {
      const group = j >> (7 - step);
      const x = row < 7 ? powers[reversed((1 << step) + group)] : row < 14 ? powers[reversed((2 << step) - 1 - group)] : (j & 1) === 0 ? 1 : powers[2 * reversed((row - 14) * 64 + (j >> 1)) + 1];
      all[row * 256 + j] = x;
      all[row * 256 + 128 + j] = Math.floor((x * 65536) / Q);
    }
  }
  factors = all;
}

/** Less than 2 q, whatever x is. */
function times<W extends Width>(d: Cpu<W>, x: U16<W>, factor: U16<W>, scaled: U16<W>): U16<W> {
  "use inline";
  return sub(mul(x, factor), mul(mulHigh16(x, scaled), splat16(d, Q)));
}

function timesRow<W extends Width>(d: Cpu<W>, x: U16<W>, table: Uint16Array, row: int, at: int): U16<W> {
  "use inline";
  return times(d, x, load(d, table, row * 256 + at), load(d, table, row * 256 + 128 + at));
}

function belowTwice<W extends Width>(d: Cpu<W>, x: U16<W>): U16<W> {
  "use inline";
  return sub(x, mul(mulHigh16(x, splat16(d, 19)), splat16(d, Q)));
}

function reduced<W extends Width>(d: Cpu<W>, x: U16<W>): U16<W> {
  "use inline";
  const less = sub(belowTwice(d, x), splat16(d, Q));
  return add(less, and(shrSigned(less, 15), splat16(d, Q)));
}

type Two<W extends Width> = [U16<W>, U16<W>];

/** Brings together what is `apart` lanes apart. Twice undoes it. */
function turned<W extends Width>(d: Cpu<W>, x: Two<W>, apart: 2 | 4 | 8): Two<W> {
  "use inline";
  if (apart === 8) return d.bytes === 16 ? x : [evenBlocks(x[0], x[1]), oddBlocks(x[0], x[1])];
  const a = as64(x[0]), b = as64(x[1]), lower = splat64(d, 0xffffffffn);
  return apart === 4 ? [as16(zipLow(a, b)), as16(zipHigh(a, b))] : [as16(or(and(a, lower), shl(b, 32))), as16(or(shr(a, 32), andNot(b, lower)))];
}

function butterfly<W extends Width>(d: Cpu<W>, x: Two<W>, table: Uint16Array, step: int, at: int, isBack: boolean): Two<W> {
  "use inline";
  if (isBack) return [belowTwice(d, add(x[0], x[1])), timesRow(d, add(sub(x[1], x[0]), splat16(d, 2 * Q)), table, 7 + step, at)];
  const t = timesRow(d, x[1], table, step, at);
  return [add(x[0], t), add(sub(x[0], t), splat16(d, 2 * Q))];
}

function farSteps<W extends Width>(d: Cpu<W>, f: Hidden, table: Uint16Array, isBack: boolean): void {
  "use inline";
  for (let i = 0; i < 4; i++) {
    const step = isBack ? 3 - i : i, apart = 256 >> step;
    for (let j = 0; j < 256; j += d.bytes) {
      const at = j + (j & -apart);
      const [a, b] = butterfly(d, [as16(load(d, f, at)), as16(load(d, f, at + apart))], table, step, j >> 1, isBack);
      store(f, at, a);
      store(f, at + apart, b);
    }
  }
}

/** From what is less than 2 q to what is less than q. */
function transform<W extends Width>(d: Cpu<W>, f: Hidden): void {
  const table = factors;
  check(f.length >= SIZE && table.length >= 4096);
  farSteps(d, f, table, false);
  for (let j = 0; j < 256; j += d.bytes) {
    let x: Two<W> = [as16(load(d, f, 2 * j)), as16(load(d, f, 2 * j + d.bytes))];
    for (const apart of [8, 4, 2] as const) x = butterfly(d, turned(d, x, apart), table, 8 - (apart === 8 ? 4 : apart === 4 ? 3 : 2), j >> 1, false);
    for (const apart of [2, 4, 8] as const) x = turned(d, x, apart);
    store(f, 2 * j, reduced(d, x[0]));
    store(f, 2 * j + d.bytes, reduced(d, x[1]));
  }
}

/** All but the division by 128. */
function transformBack<W extends Width>(d: Cpu<W>, f: Hidden): void {
  const table = factors;
  check(f.length >= SIZE && table.length >= 4096);
  for (let j = 0; j < 256; j += d.bytes) {
    let x: Two<W> = [as16(load(d, f, 2 * j)), as16(load(d, f, 2 * j + d.bytes))];
    for (const apart of [8, 4, 2] as const) x = turned(d, x, apart);
    for (const apart of [2, 4, 8] as const) x = turned(d, butterfly(d, x, table, 8 - (apart === 8 ? 4 : apart === 4 ? 3 : 2), j >> 1, true), apart);
    store(f, 2 * j, x[0]);
    store(f, 2 * j + d.bytes, x[1]);
  }
  farSteps(d, f, table, true);
}

/** The sum of the products of those in `b` with those that are `stride` bytes apart in `a`, divided by 2^16. */
function products<W extends Width>(d: Cpu<W>, a: In, stride: int, b: In, out: Hidden): void {
  const table = factors;
  check(out.length >= SIZE && table.length >= 4096);
  const divided = (x: U32<W>): U32<W> => sub(add(shr(x, 16), splat32(d, Q)), and(as32(mulHigh16(mul(as16(x), splat16(d, 62209)), splat16(d, Q))), splat32(d, 0xffff)));
  for (let at = 0; at < SIZE; at += d.bytes) {
    let even = splat32(d, 0), odd = even;
    for (let i = 0; i * SIZE < b.length; i++) {
      const x = as16(load(d, a, i * stride + at)), y = as16(load(d, b, i * SIZE + at));
      even = add(even, mulAdd16(x, timesRow(d, y, table, 14 + (at >> 8), (at & 255) >> 1)));
      odd = add(odd, mulAdd16(x, as16(rotl32s(as32(y), 16))));
    }
    store(out, at, or(divided(even), shl(divided(odd), 16)));
  }
}

/** f times `factor` plus `more`, less than q. */
function scaledAnd<W extends Width>(d: Cpu<W>, f: Hidden, factor: u16, more: In): void {
  check(f.length >= SIZE && more.length >= SIZE);
  const scaled = splat16(d, Math.floor((factor * 65536) / Q) & 0xffff);
  for (let at = 0; at < SIZE; at += d.bytes) store(f, at, reduced(d, add(times(d, as16(load(d, f, at)), splat16(d, factor), scaled), as16(load(d, more, at)))));
}

/** As many as `out` takes, from -2 to 2, plus q. */
function noise(d: Cpu<128>, seed: In, out: Hidden): void {
  const ends = new Uint32Array(out.length >> 9);
  for (let i = 0; i < ends.length; i++) ends[i] = (0x1f00 | i) >>> 0;
  const chance: Hidden = new Uint8Array(ends.length * 136);
  shakeEach(136, seed, ends, chance);
  for (let i = 0; i < ends.length * 8; i++) {
    const x = as16(load(d, chance, (i >> 3) * 136 + (i & 7) * 16));
    const pairs = add(and(x, splat16(d, 0x5555)), and(shr(x, 1), splat16(d, 0x5555)));
    const both = sub(add(and(pairs, splat16(d, 0x3333)), splat16(d, 0x3333)), and(shr(pairs, 2), splat16(d, 0x3333)));
    const lower = as8(and(both, splat16(d, 0x0f0f))), upper = as8(and(shr(both, 4), splat16(d, 0x0f0f)));
    let at = i * 64 - 16;
    for (const half of [zipLow(lower, upper), zipHigh(lower, upper)] as const) {
      store(out, (at += 16), add(widenLow8(half), splat16(d, Q - 3)));
      store(out, (at += 16), add(widenHigh8(half), splat16(d, Q - 3)));
    }
  }
}

/** Those numbers of 12 bits that are less than q, until there are 256. `out` has 16 bytes more. False if there are too few. */
function sample(chance: Uint8Array, out: Uint8Array): boolean {
  return widest(wide => {
    const d = at128(wide);
    let o = 0;
    let i = 0;
    for (; i + 16 <= chance.length && o < SIZE; i += 12) {
      const pairs = as16(shuffle(load(d, chance, i), u8x16(0, 1, 1, 2, 3, 4, 4, 5, 6, 7, 7, 8, 9, 10, 10, 11)));
      const x = shr(mul(pairs, u16x8(16, 1, 16, 1, 16, 1, 16, 1)), 4), fits = gtSigned(splat16(d, Q), x);
      o = squeeze16(d, x, topBits(pack16(and(fits, splat16(d, 128)), splat16(d, 0))), out, o);
    }
    return o >= SIZE;
  });
}

function encode(f: In, bits: u8, out: Hidden): void {
  let held: u64 = 0n;
  for (let i = 0, count = 0, o = 0; i + 2 <= f.length; i += 2) {
    held |= wrapU64(u64(f[i] | (f[i + 1] << 8)) << u64(count & 63));
    count += bits;
    if (count < 32) continue;
    store32(out, o, int(held & 0xffffffffn));
    held >>= 32n;
    count -= 32;
    o += 4;
  }
}

/** With fewer than 12 bits, each stands for the nearest multiple of q / 2^bits. */
function decode(bytes: In, bits: u8, f: Hidden): void {
  for (let i = 0, bit = 0; i + 2 <= f.length; i += 2, bit += bits) {
    const at = Math.min(bit >> 3, bytes.length - 4);
    const x = int(opaque(u64((load32(bytes, at) >>> (bit - 8 * at)) & ((1 << bits) - 1) & 4095)) & 4095n);
    const y = bits === 12 ? x : (x * Q + ((1 << bits) >> 1)) >> bits;
    f[i] = y;
    f[i + 1] = y >> 8;
  }
}

function compress(f: Hidden, bits: u8): void {
  for (let i = 0; i + 2 <= f.length; i += 2) {
    const x = int((wrapU64((wrapU64(u64(f[i] | (f[i + 1] << 8)) << u64(bits)) + 1664n) * 10321340n) >> 35n) & 0xffffn) & ((1 << bits) - 1);
    f[i] = x;
    f[i + 1] = x >> 8;
  }
}

function hashed(how: Digest, a: In, b: In): Hidden {
  const h = new Hash(how);
  h.update(a);
  h.update(b);
  return h.finish().slice();
}

function matrixFor(k: int, seed: Uint8Array): Uint8Array {
  if (factors.length === 0) fillFactors();
  const ends = new Uint32Array(k * k), matrix = new Uint8Array(k * k * SIZE + 16);
  for (let i = 0; i < ends.length; i++) ends[i] = (0x1f0000 | (Math.floor(i / k) << 8) | i % k) >>> 0;
  const chance: Hidden = new Uint8Array(ends.length * 504 + 4);
  shakeEach(168, seed, ends, chance.subarray(0, chance.length - 4));
  for (let i = 0; i < ends.length; i++) {
    let isFull = sample(declassify(chance).subarray(i * 504, i * 504 + 508), matrix.subarray(i * SIZE));
    for (let blocks = 5; !isFull; blocks *= 2) {
      const more: Hidden = new Uint8Array(blocks * 168);
      shakeEach(168, seed, ends.subarray(i, i + 1), more);
      isFull = sample(declassify(more), matrix.subarray(i * SIZE));
    }
  }
  return matrix;
}

export class KemPublicKey {
  readonly k: int;
  readonly digest: Uint8Array;

  constructor(
    readonly bytes: Uint8Array,
    private readonly t: Uint8Array,
    private readonly matrix: Uint8Array,
  ) {
    this.k = this.t.length >> 9;
    this.digest = digestOf(Digest.Sha3_256, this.bytes);
  }

  static of(bytes: Uint8Array): KemPublicKey | null {
    if (bytes.length !== 1184 && bytes.length !== 1568) return null;
    const k = Math.floor(bytes.length / 384);
    const t: Hidden = new Uint8Array(k * SIZE);
    decode(bytes.subarray(0, k * 384), 12, t);
    for (let i = 0; i < t.length; i += 2) if (declassify(t[i] | (t[i + 1] << 8)) >= Q) return null;
    return new KemPublicKey(bytes.slice(), declassify(t), matrixFor(k, bytes.subarray(k * 384)));
  }

  /** How many bits are left of a coefficient of u. */
  get bits(): u8 {
    return this.k === 3 ? 10 : 11;
  }

  get textLength(): int {
    return this.k === 3 ? 1088 : 1568;
  }

  encrypt(message: In, seed: In): Hidden {
    const { k, bits } = this;
    const small: Hidden = new Uint8Array((2 * k + 1) * SIZE), u: Hidden = new Uint8Array((k + 1) * SIZE), m: Hidden = new Uint8Array(SIZE);
    const text: Hidden = new Uint8Array(this.textLength);
    decode(message, 1, m);
    fastest(d => {
      noise(at128(d), seed, small);
      for (let i = 0; i < k; i++) transform(d, small.subarray(i * SIZE));
      scaledAnd(d, small.subarray(2 * k * SIZE), 1, m);
      for (let i = 0; i <= k; i++) {
        const f = u.subarray(i * SIZE);
        if (i < k) products(d, this.matrix.subarray(i * SIZE), k * SIZE, small.subarray(0, k * SIZE), f);
        else products(d, this.t, SIZE, small.subarray(0, k * SIZE), f);
        transformBack(d, f);
        scaledAnd(d, f, 512, small.subarray((k + i) * SIZE));
      }
    });
    compress(u.subarray(0, k * SIZE), bits);
    compress(u.subarray(k * SIZE), bits - 6);
    encode(u.subarray(0, k * SIZE), bits, text);
    encode(u.subarray(k * SIZE), bits - 6, text.subarray(k * 32 * bits));
    return text;
  }

  /** What to send. `message` is 32 random bytes, and `shared` gets as many. */
  encapsulate(message: In, shared: Hidden): Uint8Array {
    const both = hashed(Digest.Sha3_512, message, this.digest);
    shared.set(both.subarray(0, 32));
    return declassify(this.encrypt(message, both.subarray(32)));
  }
}

export class KemPrivateKey {
  readonly publicKey: KemPublicKey;
  readonly seed: Hidden;
  private readonly s: Hidden;

  /** The seed has 64 bytes. */
  constructor(k: 3 | 4, seed: In) {
    const both = hashed(Digest.Sha3_512, seed.subarray(0, 32), new Uint8Array([k]));
    const matrix = matrixFor(k, declassify(both.subarray(0, 32)));
    const small: Hidden = new Uint8Array(2 * k * SIZE), t: Hidden = new Uint8Array(k * SIZE), bytes: Hidden = new Uint8Array(k * 384 + 32);
    fastest(d => {
      noise(at128(d), both.subarray(32), small);
      for (let i = 0; i < 2 * k; i++) transform(d, small.subarray(i * SIZE));
      for (let i = 0; i < k; i++) {
        products(d, matrix.subarray(i * k * SIZE), SIZE, small.subarray(0, k * SIZE), t.subarray(i * SIZE));
        scaledAnd(d, t.subarray(i * SIZE), 65536 % Q, small.subarray((k + i) * SIZE));
      }
    });
    encode(t, 12, bytes);
    bytes.set(both.subarray(0, 32), k * 384);
    this.publicKey = new KemPublicKey(declassify(bytes), declassify(t), matrix);
    this.s = small.slice(0, k * SIZE);
    this.seed = seed.slice();
  }

  /** `text` has the right length. If it is wrong in another way, the result is of no use, and nothing shows. */
  decapsulate(text: Uint8Array): Hidden {
    const { k, bits } = this.publicKey;
    const u: Hidden = new Uint8Array((k + 2) * SIZE), message: Hidden = new Uint8Array(32);
    const v = u.subarray(k * SIZE, (k + 1) * SIZE), w = u.subarray((k + 1) * SIZE);
    decode(text.subarray(0, k * 32 * bits), bits, u.subarray(0, k * SIZE));
    decode(text.subarray(k * 32 * bits), bits - 6, v);
    fastest(d => {
      for (let i = 0; i < k; i++) transform(d, u.subarray(i * SIZE));
      products(d, this.s, SIZE, u.subarray(0, k * SIZE), w);
      transformBack(d, w);
      scaledAnd(d, w, Q - 512, v);
    });
    compress(w, 1);
    encode(w, 1, message);
    const both = hashed(Digest.Sha3_512, message, this.publicKey.digest), shared = hashed(Digest.Shake256, this.seed.subarray(32), text);
    const isRight = mask32(isSame(this.publicKey.encrypt(message, both.subarray(32)), text));
    for (let i = 0; i < 32; i++) shared[i] ^= (shared[i] ^ both[i]) & isRight;
    return shared;
  }
}
