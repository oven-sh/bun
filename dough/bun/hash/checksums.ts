"use dough";
"use on demand";
// The CRC-32 of gzip and the Adler-32 of zlib.
import * as V from "dough";
import { int, requires, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";

function timesX(power: u32, exponent: int): u32 {
  for (let i = 0; i < exponent; i++) power = ((power >>> 1) ^ ((power & 1) !== 0 ? 0xedb88320 : 0)) >>> 0;
  return power;
}

const remainders = new Uint32Array(256);
/** For each multiple of 16 bytes, what moves a block that far on. */
const factors = new BigUint64Array(34);
/** What moves three blocks to the fourth */
const toLast = new BigUint64Array(8);

function fillTables(): void {
  let power = timesX(0x80000000, 95);
  for (let i = 2; i < 34; i += 2) {
    factors[i + 1] = u64(power);
    factors[i] = u64(timesX(power, 64));
    power = timesX(power, 128);
  }
  for (let i = 0; i < 6; i++) toLast[i] = factors[6 - (i & 6) + (i & 1)];
  for (let i = 0; i < 256; i++) remainders[i] = timesX(i, 8);
}

function factorsFor<W extends Width>(d: Cpu<W, "aes">, distance: Int<16, 256>): U64<W> {
  return V.repeat(d, V.load(V.at128(d), factors, distance >> 3));
}

/** Merges `earlier` into `later` without changing the CRC. */
function fold<W extends Width>(d: Cpu<W, "aes">, earlier: U64<W>, later: U64<W>, by: U64<W>): U64<W> {
  return V.xor3(V.clmul(d, earlier, 0, by, 0), V.clmul(d, earlier, 1, by, 1), later);
}

function reduce(d: Cpu<128, "aes">, last: u64x2): u32 {
  const v = V.xor(V.clmul(d, last, 0, factorsFor(d, 16), 1), V.u64x2(V.lane(last, 1), 0n));
  const multiple = V.clmul(d, V.clmul(d, v, 0, V.splat64(d, 0xb4e5b025f7011641n), 0), 0, V.splat64(d, 0x1db710641n), 0);
  return Number(V.lane(V.xor(v, multiple), 1) & 0xffffffffn) >>> 0;
}

function byTable(crc: u32, bytes: Uint8Array): u32 {
  for (const b of bytes) crc = (remainders[(crc ^ b) & 255] ^ (crc >>> 8)) >>> 0;
  return crc;
}

const FARTHEST = 37 * 128;

function byFolding<W extends Width>(d: Cpu<W, "aes">, crc: u32, bytes: Uint8Array): u32 {
  requires(bytes.length >= 4 * d.bytes);
  const n = d.bytes;
  const at = (i: int): U64<W> => V.as64(V.load(d, bytes, i));
  let a = V.xor(at(0), V.withLane(V.splat64(d, 0n), 0, u64(crc)));
  let b = at(n);
  let c = at(2 * n);
  let e = at(3 * n);
  let i = 4 * n;
  if (n === 16 && bytes.length >= 8192) {
    // A block can be left out if it is added to those 145, 183, 211 and 300 blocks on. That is done with the second and the fourth of eight.
    let [f, g, h, k] = [at(64), at(80), at(96), at(112)];
    const kept = bytes.length - (bytes.length & 127) - FARTHEST, byOne = factorsFor(d, 16), byEight = factorsFor(d, 128);
    const eight = (word: (place: int) => U64<W>, keeps: boolean, isLeftOut: (back: int) => boolean): void => {
      let [p, q, r, s, t, u] = [word(0), word(32), word(64), word(80), word(96), word(112)];
      const plus = (x: U64<W>, y: U64<W>, back: int): [U64<W>, U64<W>] => (isLeftOut(back) ? [V.xor(x, word(16 - back)), V.xor(y, word(48 - back))] : [x, y]);
      if (keeps) [q, r] = [fold(d, word(16), q, byOne), fold(d, word(48), r, byOne)];
      [q, r] = plus(q, r, 18 * 128);
      [p, q] = plus(p, q, 23 * 128);
      [r, t] = plus(r, t, 26 * 128);
      [s, u] = plus(s, u, FARTHEST);
      [a, c, f] = [fold(d, a, p, byEight), fold(d, c, q, byEight), fold(d, f, r, byEight)];
      [g, h, k] = [fold(d, g, s, byEight), fold(d, h, t, byEight), fold(d, k, u, byEight)];
    };
    for (i = 128; i + 128 <= bytes.length; i += 128) {
      eight(place => at(i + place), i >= kept, back => V.isInside(i - back, kept));
      if (i !== FARTHEST - 128 || kept <= FARTHEST) continue;
      for (let rest = bytes.subarray(0, kept); rest.length >= FARTHEST + 128; rest = rest.subarray(128))
        eight(place => V.as64(V.load(d, rest, FARTHEST + place)), false, () => true);
      i = kept - 128;
    }
    const by = factorsFor(d, 64);
    [a, b, c, e] = [fold(d, a, f, by), g, fold(d, c, h, by), k];
  } else if (n === 16 && bytes.length >= 256) {
    let [f, g, h, k] = [at(64), at(80), at(96), at(112)];
    i = 128;
    for (const by = factorsFor(d, 128); i + 128 <= bytes.length; i += 128) {
      [a, b, c, e] = [fold(d, a, at(i), by), fold(d, b, at(i + 16), by), fold(d, c, at(i + 32), by), fold(d, e, at(i + 48), by)];
      [f, g, h, k] = [fold(d, f, at(i + 64), by), fold(d, g, at(i + 80), by), fold(d, h, at(i + 96), by), fold(d, k, at(i + 112), by)];
    }
    const by = factorsFor(d, 64);
    [a, b, c, e] = [fold(d, a, f, by), fold(d, b, g, by), fold(d, c, h, by), fold(d, e, k, by)];
  }
  for (const by = factorsFor(d, 4 * n); i + 4 * n <= bytes.length; i += 4 * n) {
    a = fold(d, a, at(i), by);
    b = fold(d, b, at(i + n), by);
    c = fold(d, c, at(i + 2 * n), by);
    e = fold(d, e, at(i + 3 * n), by);
  }
  const byOne = factorsFor(d, n);
  return byVectors(d, fold(d, fold(d, fold(d, a, b, byOne), c, byOne), e, byOne), bytes, i);
}

/** `first` stands for what is before `from`. */
function byVectors<W extends Width>(d: Cpu<W, "aes">, first: U64<W>, bytes: Uint8Array, from: usize): u32 {
  "use inline";
  requires(bytes.length >= 16);
  const n = d.bytes, narrow = V.at128(d), byOne = factorsFor(d, n);
  let e = first, i = from;
  for (; i + n <= bytes.length; i += n) e = fold(d, e, V.as64(V.load(d, bytes, i)), byOne);
  if (n < 64) return byBlocks(narrow, n > 16 ? fold(narrow, V.block(e, 0), V.block(e, 1), factorsFor(narrow, 16)) : V.block(e, 0), bytes, i);
  const moved = fold(d, e, V.splat64(d, 0n), V.load(d, toLast, 0));
  return byBlocks(narrow, V.xor(V.xor3(V.block(moved, 0), V.block(moved, 1), V.block(moved, 2)), V.block(e, 3)), bytes, i);
}

const shifts = new Uint8Array(48);
for (let i = 0; i < 48; i++) shifts[i] = i >> 4 === 1 ? i - 16 : 0x80;

/** `last` stands for what is before `from`. */
function byBlocks(d: Cpu<128, "aes">, last: u64x2, bytes: Uint8Array, from: usize): u32 {
  "use inline";
  requires(bytes.length >= 16);
  const by = factorsFor(d, 16);
  let i = from;
  for (; i + 16 <= bytes.length; i += 16) last = fold(d, last, V.as64(V.load(d, bytes, i)), by);
  if (i >= bytes.length) return reduce(d, last);
  const rest = (bytes.length - i) & 15;
  const down = V.load(d, shifts, 16 + rest);
  const end = V.choose(V.gtSigned(V.splat8(d, 0), down), V.load(d, bytes, bytes.length - 16), V.shuffle(V.as8(last), down));
  return reduce(d, fold(d, V.as64(V.shuffle(V.as8(last), V.load(d, shifts, rest))), V.as64(end), by));
}

function short(d: Cpu<128, "aes">, crc: u32, bytes: Uint8Array): u32 {
  requires(bytes.length >= 16);
  return byBlocks(d, V.xor(V.as64(V.load(d, bytes, 0)), V.u64x2(u64(crc), 0n)), bytes, 16);
}

function remainder(crc: u32, bytes: Uint8Array): u32 {
  return V.widestAes(widest => {
    const d = V.withAes(widest);
    if (d === null || bytes.length < 16) return byTable(crc, bytes);
    if (d.bytes === 64 && bytes.length >= 64 && bytes.length < 256)
      return byVectors(d, V.xor(V.as64(V.load(d, bytes, 0)), V.withLane(V.splat64(d, 0n), 0, u64(crc))), bytes, 64);
    if (bytes.length < 128) return short(V.at128(d), crc, bytes);
    return bytes.length >= 4 * d.bytes ? byFolding(d, crc, bytes) : byFolding(V.at128(d), crc, bytes);
  });
}

export function crc32(bytes: Uint8Array, start: u32): u32 {
  if (Atomics.load(remainders, 255) === 0) fillTables();
  return ~remainder(~start >>> 0, bytes) >>> 0;
}

const weights = new Uint8Array(128);
for (let i = 0; i < 64; i++) weights[i] = 64 - i;
const lanes: PerThread<Uint32Array> = new Uint32Array(16);

function total<T extends Vector>(v: T): int {
  lanes.fill(0);
  V.store(lanes, 0, v);
  let sum = 0;
  for (const x of lanes) sum += x;
  return sum;
}

/** A byte counts in `b` once for every byte up to the end of its vector, and `d.bytes` times for every vector behind it. */
function adlerOfPiece<W extends Width>(d: Cpu<W>, adler: u32, bytes: Uint8Array): u32 {
  const left = V.load(d, weights, 64 - d.bytes);
  let sum = V.splat64(d, 0n);
  let before = sum;
  let weighted = V.splat32(d, 0);
  let i = 0;
  for (; i + d.bytes <= bytes.length; i += d.bytes) {
    const x = V.load(d, bytes, i);
    before = V.add(before, sum);
    sum = V.add(sum, V.sum8(x));
    weighted = V.add(weighted, V.mulAdd16(V.mulAdd8(x, left), V.splat16(d, 1)));
  }
  let a = adler & 0xffff;
  let b = (adler >>> 16) + a * i;
  if (i > 0) {
    b += total(before) * d.bytes + total(weighted);
    a += total(sum);
  }
  for (; i < bytes.length; i++) b += a += bytes[i];
  return 0 + (b % 65521) * 65536 + (a % 65521);
}

export function sumOfBytes(bytes: Uint8Array): int {
  const d = V.simd128();
  let sums = V.splat64(d, 0n);
  let i = 0;
  for (; i + 16 <= bytes.length; i += 16) sums = V.add(sums, V.sum8(V.load(d, bytes, i)));
  let sum = int(wrapU64(V.lane(sums, 0) + V.lane(sums, 1)) & 0xffffffffffffn);
  for (; i < bytes.length; i++) sum += bytes[i];
  return sum;
}

function adlerWith<W extends Width>(d: Cpu<W>, adler: u32, bytes: Uint8Array): u32 {
  for (let i = 0; i < bytes.length; i += 32768) adler = adlerOfPiece(d, adler, bytes.subarray(i, i + 32768));
  return adler;
}

/** How often each of 256 bytes counts, less 129, which fits in a byte with a sign. */
const reduced = new Uint8Array(256);
for (let i = 0; i < 256; i++) reduced[i] = 127 - i;

/** Groups of 128 bytes, whose weights are less by 65. Products of opposite signs are added in 16 bits. */
function adlerOfGroups<W extends Width>(d: Cpu<W, "avx2">, adler: u32, bytes: Uint8Array): u32 {
  requires(bytes.length <= 32768);
  const [l0, l1, l2, l3] = [V.load(d, reduced, 64), V.load(d, reduced, 96), V.load(d, reduced, 128), V.load(d, reduced, 160)];
  const ones = V.splat16(d, 1);
  let [before, sum, weighted] = [V.splat64(d, 0n), V.splat64(d, 0n), V.splat32(d, 0)];
  for (let i = 0; d.bytes === 64 && i + 128 <= bytes.length; i += 128) {
    const [x0, x2] = [V.load(d, bytes, i), V.load(d, bytes, i + 64)];
    before = V.add(before, sum);
    sum = V.add(sum, V.add(V.sum8(x0), V.sum8(x2)));
    weighted = V.add(weighted, V.mulAdd16(V.add(V.mulAdd8(x0, l0), V.mulAdd8(x2, l2)), ones));
  }
  for (let i = 0; d.bytes === 32 && i + 128 <= bytes.length; i += 128) {
    const [x0, x1, x2, x3] = [V.load(d, bytes, i), V.load(d, bytes, i + 32), V.load(d, bytes, i + 64), V.load(d, bytes, i + 96)];
    V.prefetch(d, bytes, i + 768);
    V.prefetch(d, bytes, i + 832);
    before = V.add(before, sum);
    sum = V.add(sum, V.add(V.add(V.sum8(x0), V.sum8(x1)), V.add(V.sum8(x2), V.sum8(x3))));
    const outer = V.add(V.mulAdd8(x0, l0), V.mulAdd8(x3, l3)), inner = V.add(V.mulAdd8(x1, l1), V.mulAdd8(x2, l2));
    weighted = V.add(weighted, V.add(V.mulAdd16(outer, ones), V.mulAdd16(inner, ones)));
  }
  const a = adler & 0xffff;
  const b = (adler >>> 16) + a * bytes.length + total(before) * 128 + ((total(weighted) + 65 * total(sum)) >>> 0);
  return 0 + (b % 65521) * 65536 + ((a + total(sum)) % 65521);
}

function adlerByGroups<W extends Width>(d: Cpu<W, "avx2">, adler: u32, bytes: Uint8Array): u32 {
  const first = bytes.length < 8192 ? 0 : V.toAligned(d, bytes);
  const whole = bytes.length - ((bytes.length - first) & 127);
  if (first > 0) adler = adlerOfPiece(V.at128(d), adler, bytes.subarray(0, first));
  for (let i = first; i < whole; i += 32768) adler = adlerOfGroups(d, adler, bytes.subarray(i, Math.min(i + 32768, whole)));
  return adlerOfPiece(d, adler, bytes.subarray(whole));
}

type Wide = Cpu<512, "avx2" | "avx512">;

/** Of the lower halves of the lanes, and of the upper halves above them, neither of which overflows. */
function halves(v: u64x8): u64 {
  "use inline";
  const four = V.add(V.low(v), V.high(v));
  const two = V.add(V.low(four), V.high(four));
  return wrapU64(V.lane(two, 0) + V.lane(two, 1));
}

function adlerOfPart(d: Wide, adler: u32, bytes: Uint8Array, at: usize, count: Int<0, 64>): u32 {
  "use inline";
  requires(at + count <= bytes.length);
  const x = V.loadPart(d, bytes, at, count);
  const sums = V.shl(V.dot8(d, V.splat32(d, 0), x, V.splat8(d, 1)), 19);
  const both = halves(V.as64(V.dot8(d, sums, x, V.load(d, weights, 64 - count))));
  const [low, high] = [int(both & 0xffffffffn), int(both >> 32n)];
  const a = adler & 0xffff;
  const b = (adler >>> 16) + a * count + (low & 0x7ffff) + (high & 0x7ffff);
  return 0 + (b % 65521) * 65536 + ((a + (low >>> 19) + (high >>> 19)) % 65521);
}

/** The lanes do not overflow within 32768 bytes. */
function adlerOfFours(d: Wide, adler: u32, bytes: Uint8Array, from: usize, to: usize): u32 {
  requires(to <= bytes.length);
  const [l0, l1, l2, l3] = [V.load(d, reduced, 0), V.load(d, reduced, 64), V.load(d, reduced, 128), V.load(d, reduced, 192)];
  const none = V.splat32(d, 0);
  let [before, sum, w0, w1, w2, w3] = [V.as64(none), V.as64(none), none, none, none, none];
  for (let i = from; i + 256 <= to; i += 256) {
    const [x0, x1, x2, x3] = [V.load(d, bytes, i), V.load(d, bytes, i + 64), V.load(d, bytes, i + 128), V.load(d, bytes, i + 192)];
    before = V.add(before, sum);
    sum = V.add(sum, V.add(V.add(V.sum8(x0), V.sum8(x1)), V.add(V.sum8(x2), V.sum8(x3))));
    w0 = V.dot8(d, w0, x0, l0);
    w1 = V.dot8(d, w1, x1, l1);
    w2 = V.dot8(d, w2, x2, l2);
    w3 = V.dot8(d, w3, x3, l3);
  }
  const w = V.as64(V.add(V.add(w0, w1), V.add(w2, w3)));
  const weighted = V.and(V.add(V.add(w, V.shr(w, 32)), V.add(V.shl(sum, 7), sum)), V.splat64(d, 0xffffffffn));
  const all = (v: u64x8): u64 => halves(v) & 0xffffffffffn;
  const a = u64(adler & 0xffff);
  const b = u64(adler >>> 16) + a * (u64(to - from) & 0xffffn) + all(before) * 256n + all(weighted);
  return 0 + int(b % 65521n) * 65536 + int((a + all(sum)) % 65521n);
}

function adlerByDots(d: Wide, adler: u32, bytes: Uint8Array): u32 {
  let i = 0;
  while (i + 256 <= bytes.length) {
    const end = i + (Math.min(bytes.length - i, 32768) & ~255);
    adler = adlerOfFours(d, adler, bytes, i, Math.min(end, bytes.length));
    i = end;
  }
  for (; i + 64 < bytes.length; i += 64) adler = adlerOfPart(d, adler, bytes, i, 64);
  return i < bytes.length ? adlerOfPart(d, adler, bytes, i, Math.min(bytes.length - i, 64)) : adler;
}

function adlerOfFew(d: Wide, adler: u32, bytes: Uint8Array): u32 {
  requires(bytes.length <= 64);
  return adlerOfPart(d, adler, bytes, 0, bytes.length);
}

function adlerBySums(adler: u32, bytes: Uint8Array): u32 {
  "use noinline";
  const d256 = V.simd256();
  if (d256 === null) return adlerWith(V.simd128(), adler, bytes);
  if (bytes.length < 512) return adlerOfPiece(d256, adler, bytes);
  return V.wideFor(bytes.length, d => {
    const some = V.withAvx2(d);
    return some !== null ? adlerByGroups(some, adler, bytes) : adlerWith(d, adler, bytes);
  });
}

export function adler32(bytes: Uint8Array, start: u32): u32 {
  "use inline";
  const d = V.simd512();
  if (d === null) return adlerBySums(start, bytes);
  return bytes.length <= 64 ? adlerOfFew(d, start, bytes) : adlerByDots(d, start, bytes);
}
