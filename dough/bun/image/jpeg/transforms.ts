"use dough";
"use on demand";
// The cosine transforms of jsc/bindings/highway_jpeg.cpp
import * as V from "dough";
import { load64, requires, store64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { blockAt, COLUMNS, placeOf, ROWS } from "./input.ts";

type Wide = Cpu<256, "avx2">;
type Widest = Cpu<512, "avx2" | "avx512">;

/**
 * For the sizes 2 to 8, 10, 12 and 14: a row weighs 8 coefficients for sample `i` and, the odd ones negated, for the one that mirrors it.
 */
const WEIGHTS = new Int16Array([
  16384, 29692, 0, -10426, 0, 6967, 0, -5906,
  8192, 10033, 5793, 0, 0, 0, 0, 0,
  8192, 0, -11586, 0, 0, 0, 0, 0,
  16384, 20995, 15137, 7373, 0, -4926, -6270, -4176,
  16384, 8697, -15137, -17799, 0, 11893, 6270, -1730,
  8192, 11019, 9372, 6810, 3580, 0, 0, 0,
  8192, 6810, -3580, -11018, -9372, 0, 0, 0,
  8192, 0, -11584, 0, 11584, 0, 0, 0,
  8192, 11190, 10033, 8192, 5793, 2998, 0, 0,
  8192, 8192, 0, -8192, -11586, -8192, 0, 0,
  8192, 2998, -10033, -8192, 5793, 11190, 0, 0,
  8192, 11295, 10438, 9058, 7223, 5027, 2578, 0,
  8192, 9058, 2578, -5027, -10438, -11295, -7223, 0,
  8192, 5027, -7223, -11295, -2578, 9058, 10438, 0,
  8192, 0, -11585, 0, 11585, 0, -11585, 0,
  8192, 11363, 10703, 9633, 8192, 6437, 4433, 2260,
  8192, 9633, 4433, -2259, -8192, -11362, -10704, -6436,
  8192, 6437, -4433, -11362, -8192, 2261, 10704, 9633,
  8192, 2260, -10703, -6436, 8192, 9633, -4433, -11363,
  8192, 11443, 11019, 10322, 9373, 8192, 6810, 5260,
  8192, 10323, 6810, 1812, -3580, -8192, -11018, -11442,
  8192, 8192, 0, -8192, -11586, -8192, 0, 8192,
  8192, 5260, -6810, -11442, -3580, 8192, 11018, 1812,
  8192, 1812, -11019, -5260, 9373, 8192, -6810, -10322,
  8192, 11487, 11190, 10703, 10033, 9192, 8192, 7053,
  8192, 10703, 8192, 4433, 0, -4433, -8192, -10703,
  8192, 9192, 2998, -4433, -10033, -11485, -8192, -1512,
  8192, 7053, -2998, -10703, -10033, -1512, 8192, 11486,
  8192, 4433, -8192, -10704, 0, 10704, 8192, -4433,
  8192, 1513, -11190, -4433, 10033, 7053, -8192, -9191,
  8192, 11513, 11295, 10935, 10438, 9810, 9058, 8192,
  8192, 10935, 9058, 6164, 2578, -1297, -5026, -8192,
  8192, 9810, 5027, -1297, -7223, -10934, -11295, -8192,
  8192, 8192, 0, -8192, -11586, -8192, 0, 8192,
  8192, 6164, -5027, -11512, -7223, 3826, 11295, 8192,
  8192, 3826, -9058, -9809, 2578, 11512, 5026, -8192,
  8192, 1297, -11295, -3826, 10438, 6164, -9058, -8192,
]);
const FIRST_ROWS = new Uint8Array([0, 0, 0, 1, 3, 5, 8, 11, 15, 0, 19, 0, 24, 0, 30]);
/** The coefficients that meet in a lane: of a column, and of a row */
const DOWN = new Uint8Array([0, 4, 2, 6, 1, 3, 5, 7]);
const ACROSS = new Uint8Array([0, 2, 4, 6, 1, 3, 5, 7]);
const NOTHING = 0x80;
/** Where the columns 0 and 2 of either block are, for a row, its mirror, the next row and its mirror */
const FIRST_COLUMNS = new Uint32Array([0, 8, 2, 10, 16, 24, 18, 26, 0, 8, 2, 10, 16, 24, 18, 26]);
const UPPER_HALVES = new Uint32Array([8, 9, 10, 11, 12, 13, 14, 15, 24, 25, 26, 27, 28, 29, 30, 31]);

class Basis {
  readonly half: Int<1, 7>;
  readonly extraBits: Int<0, 2>;
  readonly down: Inline<Uint8Array, 128> = new Uint8Array(128);
  /** Four vectors for the outer four samples, four for the inner ones, and the order of the results */
  readonly across: Inline<Uint8Array, 144> = new Uint8Array(144);
  /** That of two blocks */
  readonly sideBySide: Inline<Uint8Array, 64> = new Uint8Array(64);

  constructor(readonly size: Int<2, 14>) {
    this.half = (size + 1) >> 1;
    this.extraBits = size === 2 ? 2 : size === 4 ? 1 : 0;
    const pair = (sample: u8, order: Uint8Array, i: u8): u32 =>
      ((this.weight(sample, order[2 * i]) & 0xffff) | (this.weight(sample, order[2 * i + 1]) << 16)) >>> 0;
    for (let sample = 0; sample < 8; sample++) {
      for (let i = 0; i < 4; i++) {
        V.store32(this.down, 16 * sample + 4 * i, pair(sample, DOWN, i));
        V.store32(this.across, 64 * (sample >> 2) + 16 * i + 4 * (sample & 3), pair(sample, ACROSS, i));
      }
    }
    for (let i = 0; i < 16; i++) {
      const x = i & (size <= 8 ? 7 : 15), mirror = size - 1 - x, nearer = Math.min(x, mirror);
      this.across[128 + i] = x >= size ? NOTHING : i - x + (nearer >> 2) * 8 + (nearer & 3) + (x <= mirror ? 0 : 4);
    }
    for (let i = 0, room = size <= 8 ? 16 : 32; i < 64; i++) {
      const block = i % room < size ? 0 : 1, x = Math.min((i % room) - block * size, size - 1), nearer = Math.min(x, size - 1 - x);
      const slot = 2 * Math.trunc(i / room) + block, within = 8 * ((nearer >> 1) & 1) + (x === nearer ? 0 : 4) + (slot & 3);
      this.sideBySide[i] = 64 * (nearer >> 2) + 32 * (nearer & 1) + 16 * (slot >> 2) + within;
    }
  }

  weight(sample: u8, k: u8): i16 {
    return sample < this.half ? WEIGHTS[8 * (FIRST_ROWS[this.size] + sample) + k] : 0;
  }
}

const bases: (Basis | null)[] = [null, null, null, null, null, null, null, null, null, null, null, null, null, null, null];

function clamped(x: int, least: int, most: int): int {
  return Math.max(least, Math.min(x, most));
}

/** Through the weight of column 0 in the second pass, 16 rounds the result and 4096 adds 128. */
function biasFor(d: Wide, shift: Int<11, 13>): U32<256> {
  "use inline";
  return V.withLane(V.splat32(d, 1 << (shift - 1)), 0, ((4096 + 16) << shift) + (1 << (shift - 1)));
}

/** `kind` is the size, but 8 for those from 5 on and 16 for those from 10 on. */
function inverseWide<K extends Exact<int>>(
  d: Wide,
  kind: K,
  blocks: Int16Array,
  count: u32,
  quant: Int16Array,
  { size, half, down, across }: Basis,
  out: Uint8Array,
  stride: u32,
): void {
  const extraBits = kind === 2 ? 2 : kind === 4 ? 1 : 0, shift = 11 + extraBits, isLarge = kind === 16;
  const bias = biasFor(d, shift), order = V.loadBlock(d, across, 128), notFirst = V.withLane(V.splat16(d, 0xffff), 0, 0);
  /** Four samples and those that mirror them */
  const samples = (rows: U32<256>, first: 0 | 64): U16<256> => {
    const weigh = (columns: U32<256>, at: int): U32<256> => V.mulAdd16(V.as16(columns), V.as16(V.loadBlock(d, across, first + at)));
    const once = weigh(V.pick32(rows, 0, 0, 0, 0), 0), even = V.add(once, kind === 2 ? once : weigh(V.pick32(rows, 1, 1, 1, 1), 16));
    const odd = V.add(weigh(V.pick32(rows, 2, 2, 2, 2), 32), weigh(V.pick32(rows, 3, 3, 3, 3), 48));
    return V.pack32(V.shrSigned(V.add(even, odd), 18 + extraBits), V.shrSigned(V.sub(even, odd), 18 + extraBits));
  };
  for (let i = 0; i < count; i++) {
    const block = blockAt(blocks, i), to = out.subarray(i * size);
    const a = V.load(d, block, 0), b = V.load(d, block, 16), c = V.load(d, block, 32), e = V.load(d, block, 48);
    if (kind > 4 && V.isZero(V.or(V.or(V.and(a, notFirst), b), V.or(c, e)))) {
      const row = V.splat8(V.at128(d), clamped((((((block[0] * quant[0]) << 16) >> 16) + 4) >> 3) + 128, 0, 255));
      for (let y = 0; y < size; y++) {
        if (isLarge) V.store(to, y * stride, row);
        else store64(to, y * stride, V.lane(V.as64(row), 0));
      }
      continue;
    }
    const in04 = V.mul(a, V.load(d, quant, 0)), in26 = V.mul(b, V.load(d, quant, 16));
    const in13 = V.mul(c, V.load(d, quant, 32)), in57 = V.mul(e, V.load(d, quant, 48));
    /** Row `y`, then the one that mirrors it */
    const rowsAt = (y: Int<0, 7>): U32<256> => {
      const weigh = (rows: U16<256>, k: Int<0, 3>): U32<256> => V.mulAdd16(rows, V.as16(V.loadSplat32(d, down, 16 * y + 4 * k)));
      const once = weigh(in04, 0), odd = V.add(weigh(in13, 2), weigh(in57, 3));
      const even = V.add(V.add(bias, once), kind === 2 ? once : weigh(in26, 1));
      return V.as32(V.unzip64(V.packSigned32(V.shrSigned(V.add(even, odd), shift), V.shrSigned(V.sub(even, odd), shift))));
    };
    for (let y = 0; y < half; y += isLarge ? 1 : 2) {
      const rows = rowsAt(y), next = Math.min(y + 1, half - 1);
      if (isLarge) {
        const bytes = V.shuffle(V.pack16(samples(rows, 0), samples(rows, 64)), order);
        V.store(to, y * stride, V.block(bytes, 0));
        V.store(to, (size - 1 - y) * stride, V.block(bytes, 1));
      } else {
        const bytes = V.as64(V.shuffle(V.pack16(samples(rows, 0), samples(rowsAt(next), 0)), order));
        store64(to, y * stride, V.lane(bytes, 0));
        store64(to, next * stride, V.lane(bytes, 1));
        store64(to, (size - 1 - y) * stride, V.lane(bytes, 2));
        store64(to, (size - 1 - next) * stride, V.lane(bytes, 3));
      }
    }
  }
}

/** Two blocks at a time, one in either half. The second pass has four rows of both in either half, for two samples. */
function inverseWidest<K extends Exact<int>>(
  d: Widest,
  kind: K,
  blocks: Int16Array,
  count: u32,
  quant: Int16Array,
  { size, half, down, across, sideBySide }: Basis,
  out: Uint8Array,
  stride: u32,
): void {
  const extraBits = kind === 2 ? 2 : kind === 4 ? 1 : 0, shift = 11 + extraBits, narrow = V.at256(d);
  const bias = V.join(d, biasFor(narrow, shift), biasFor(narrow, shift)), order = V.load(d, sideBySide, 0);
  const halves = (one: Int16Array, other: Int16Array, at: u8): U16<512> => V.join(d, V.load(narrow, one, at), V.load(narrow, other, at));
  const q04 = halves(quant, quant, 0), q26 = halves(quant, quant, 16), q13 = halves(quant, quant, 32), q57 = halves(quant, quant, 48);
  const c02 = V.load(d, FIRST_COLUMNS, 0), c46 = V.add(c02, V.splat32(d, 1)), c13 = V.add(c02, V.splat32(d, 4));
  const c57 = V.add(c02, V.splat32(d, 5));
  const weights = (at: u8): U16<512> => V.as16(V.join(d, V.loadSplat32(narrow, across, at), V.loadSplat32(narrow, across, at + 4)));
  const w0 = weights(0), w1 = weights(16), w2 = weights(32), w3 = weights(48);
  const w4 = weights(8), w5 = weights(24), w6 = weights(40), w7 = weights(56);
  for (let i = 0; i < count; i += 2) {
    const one = blockAt(blocks, i), other = blockAt(blocks, Math.min(i + 1, count - 1)), to = out.subarray(i * size);
    const in04 = V.mul(halves(one, other, 0), q04), in26 = V.mul(halves(one, other, 16), q26);
    const in13 = V.mul(halves(one, other, 32), q13), in57 = V.mul(halves(one, other, 48), q57);
    const rowsAt = (y: Int<0, 7>): U32<512> => {
      const weight = (k: Int<0, 3>): U16<512> => V.as16(V.loadSplat32(d, down, 16 * y + 4 * k));
      const even = V.dot16(d, V.dot16(d, bias, in04, weight(0)), kind === 2 ? in04 : in26, weight(kind === 2 ? 0 : 1));
      const some = V.mulAdd16(in13, weight(2)), odd = kind === 3 ? some : V.dot16(d, some, in57, weight(3));
      return V.as32(V.packSigned32(V.shrSigned(V.add(even, odd), shift), V.shrSigned(V.sub(even, odd), shift)));
    };
    for (let y = 0; y < half; y += 2) {
      const next = Math.min(y + 1, half - 1), upper = rowsAt(y), lower = rowsAt(next);
      const columns = (index: U32<512>): U16<512> => V.as16(V.permute32x2(d, upper, lower, index));
      const of02 = columns(c02), of46 = columns(c46), of13 = columns(c13), of57 = columns(c57);
      const samples = (a: U16<512>, b: U16<512>, c: U16<512>, e: U16<512>): U16<512> => {
        const once = V.mulAdd16(of02, a), even = kind === 3 ? once : kind === 2 ? V.add(once, once) : V.dot16(d, once, of46, b);
        const some = V.mulAdd16(of13, c), odd = kind === 3 ? some : V.dot16(d, some, of57, e);
        return V.packSigned32(V.shrSigned(V.add(even, odd), 18 + extraBits), V.shrSigned(V.sub(even, odd), 18 + extraBits));
      };
      const outer = samples(w0, w1, w2, w3), bytes = V.pack16(outer, kind < 8 ? outer : samples(w4, w5, w6, w7));
      if (kind < 16) {
        const rows = V.permute8(d, bytes, order);
        V.store(to, y * stride, V.block(rows, 0));
        V.store(to, (size - 1 - y) * stride, V.block(rows, 1));
        V.store(to, next * stride, V.block(rows, 2));
        V.store(to, (size - 1 - next) * stride, V.block(rows, 3));
        continue;
      }
      const from = (at: u8): U16<512> => samples(weights(at), weights(at + 16), weights(at + 32), weights(at + 48));
      const inner = V.pack16(from(64), from(72)), first = V.permute8x2(d, bytes, inner, order);
      const second = V.permute8x2(d, bytes, inner, V.add(order, V.splat8(d, 16)));
      V.store(to, y * stride, V.low(first));
      V.store(to, (size - 1 - y) * stride, V.high(first));
      V.store(to, next * stride, V.low(second));
      V.store(to, (size - 1 - next) * stride, V.high(second));
    }
  }
}

function inversePlainly(block: Int16Array, quant: Int16Array, basis: Basis, out: Uint8Array, stride: u32): void {
  const { size, half, extraBits } = basis;
  const given: Inline<Int16Array, 8> = new Int16Array(8), rows: Inline<Int16Array, 112> = new Int16Array(112);
  const transform = (from: Int16Array, bias: i32, shift: u8, put: (at: u8, value: i32) => void): void => {
    for (let i = 0; i < half; i++) {
      let even = bias, odd: i32 = 0;
      for (let k = 0; k < 8; k += 2) {
        even = (even + basis.weight(i, k) * from[k] * (size === 2 ? 2 : 1)) | 0;
        odd = (odd + basis.weight(i, k + 1) * from[k + 1]) | 0;
      }
      put(size - 1 - i, (even - odd) >> shift);
      put(i, (even + odd) >> shift);
    }
  };
  if (size > 4 && block.every((c, i) => i === 0 || c === 0)) {
    const mean = clamped((((((block[0] * quant[0]) << 16) >> 16) + 4) >> 3) + 128, 0, 255);
    for (let y = 0; y < size; y++) out.fill(mean, y * stride, y * stride + size);
    return;
  }
  for (let x = 0; x < 8; x++) {
    for (let k = 0; k < 8; k++) given[k] = block[ROWS[k] + COLUMNS[x]] * quant[ROWS[k] + COLUMNS[x]];
    const bias = ((x === 0 ? 4096 + 16 : 0) << (11 + extraBits)) + (1 << (10 + extraBits));
    transform(given, bias, 11 + extraBits, (y, value) => void (rows[8 * y + x] = clamped(value, -32768, 32767)));
  }
  for (let y = 0; y < size; y++)
    transform(rows.subarray(8 * y), 0, 18 + extraBits, (x, value) => void (out[y * stride + x] = clamped(value, 0, 255)));
}

/** `size` by `size` samples for each block, side by side. It may write 32 bytes for the last one. */
export function inverseTransform(blocks: Int16Array, count: u32, quant: Int16Array, size: Int<2, 14>, out: Uint8Array, stride: u32): void {
  const basis = (bases[size] ??= new Basis(size)), widest = V.simd512(), wide = V.simd256();
  const run = <K extends Exact<int>>(kind: K): void => {
    if (widest !== null) inverseWidest(widest, kind, blocks, count, quant, basis, out, stride);
    else if (wide !== null) inverseWide(wide, kind, blocks, count, quant, basis, out, stride);
  };
  if (wide === null) for (let i = 0; i < count; i++) inversePlainly(blockAt(blocks, i), quant, basis, out.subarray(i * size), stride);
  else if (size > 8) run(16);
  else if (size > 4) run(8);
  else if (size === 4) run(4);
  else if (size === 3) run(3);
  else run(2);
}

/** Half of the divisor, its reciprocal, and what shifts the rest away, for each coefficient */
export type Divisors = Inline<Uint16Array, 192>;

/** The transform leaves 8 times the coefficients. `quant` is in zigzag order. */
export function divisorsFor(quant: Uint8Array): Divisors {
  const all: Divisors = new Uint16Array(192);
  for (let k = 0; k < 64; k++) {
    const divisor = 8 * Math.max(quant[k], 1), bits = 31 - Math.clz32(divisor);
    const whole = Math.trunc((65536 << bits) / divisor), rest = (65536 << bits) % divisor;
    all[placeOf(k)] = (divisor >> 1) + (rest !== 0 && rest <= divisor >> 1 ? 1 : 0);
    all[64 + placeOf(k)] = rest === 0 ? whole >> 1 : rest <= divisor >> 1 ? whole : whole + 1;
    all[128 + placeOf(k)] = 1 << (16 - bits + (rest === 0 ? 1 : 0));
  }
  return all;
}

class Forward {
  readonly basis = new Basis(8);
  /** For the outer two pairs of samples of a row, and for the inner two */
  readonly across: Inline<Int16Array, 32> = new Int16Array(32);
  readonly down: Inline<Uint8Array, 64> = new Uint8Array(64);
  /** For each 16 of the 64 bytes that a block is packed to: what takes them to zigzag order */
  readonly zigzag: Inline<Uint8Array, 256> = new Uint8Array(256);
  /** For all, as two vectors are packed */
  readonly atOnce: Inline<Uint8Array, 64> = new Uint8Array(64);

  constructor() {
    const weight = (sample: u8, k: u8): u16 => this.basis.weight(sample, k) & 0xffff;
    for (let i = 0; i < 32; i++) this.across[i] = weight(2 * (i >> 4) + (i & 1), ACROSS[(i >> 1) & 7]);
    for (let k = 0; k < 8; k++) {
      V.store32(this.down, 8 * k, (weight(0, k) | (weight(1, k) << 16)) >>> 0);
      V.store32(this.down, 8 * k + 4, (weight(3, k) | (weight(2, k) << 16)) >>> 0);
    }
    this.zigzag.fill(NOTHING);
    for (let k = 0; k < 64; k++) {
      const at = placeOf(k);
      this.zigzag[64 * (at >> 4) + k] = at & 15;
      this.atOnce[k] = 16 * ((at >> 3) & 3) + 8 * (at >> 5) + (at & 7);
    }
  }
}

let forward: Forward | null = null;

function forwardWide<P extends Exact<boolean>>(
  d: Wide,
  inPlanes: P,
  { across, down, zigzag }: Forward,
  samples: Uint8Array,
  stride: u32,
  count: u32,
  divisors: Uint16Array,
  blocks: Int16Array,
  masks: BigUint64Array,
): void {
  requires(divisors.length >= 192);
  const narrow = V.at128(d), signs = V.join(d, V.splat8(narrow, 1), V.as8(V.splat16(narrow, 0xff01)));
  const outerOrder = V.as8(V.splat32(d, 0x06010700)), innerOrder = V.as8(V.splat32(d, 0x04030502));
  const pairUp = (first: U32<256>, second: U32<256>, shift: u8): U16<256> => {
    const half = V.splat32(d, 1 << (shift - 1));
    return V.as16(V.choose(V.splat32(d, 0xffff), V.shr(V.add(first, half), shift), V.shl(V.add(second, half), 16 - shift)));
  };
  for (let i = 0; i < count; i++) {
    const row = (y: u8): U32<256> => {
      const bytes = V.as8(V.splat64(d, load64(samples, y * stride + 8 * i)));
      const weigh = (order: U8<256>, at: u8): U32<256> => V.mulAdd16(V.mulAdd8(V.shuffle(bytes, order), signs), V.load(d, across, at));
      return V.add(weigh(outerOrder, 0), weigh(innerOrder, 16));
    };
    const r01 = pairUp(row(0), row(1), 11), r76 = pairUp(row(7), row(6), 11);
    const r32 = pairUp(row(3), row(2), 11), r45 = pairUp(row(4), row(5), 11);
    const sums01 = V.add(r01, r76), sums32 = V.add(r32, r45), less01 = V.sub(r01, r76), less32 = V.sub(r32, r45);
    const for04 = V.add(sums01, sums32), for26 = V.sub(sums01, sums32);
    const weigh = (rows: U16<256>, at: Int<0, 15>): U32<256> => V.mulAdd16(rows, V.as16(V.loadSplat32(d, down, 4 * at)));
    const odd = (k: Int<0, 7>): U32<256> => V.add(weigh(less01, 2 * k), weigh(less32, 2 * k + 1));
    const block = blockAt(blocks, i);
    /** What the masks are made of */
    const quantize = (first: U32<256>, second: U32<256>, at: 0 | 16 | 32 | 48): U16<256> => {
      const value = pairUp(first, second, 15), sign = V.shrSigned(value, 15);
      const rounded = V.add(V.magnitude16(value), V.load(d, divisors, at));
      const size = V.mulHigh16(V.mulHigh16(rounded, V.load(d, divisors, 64 + at)), V.load(d, divisors, 128 + at));
      V.store(block, at, V.sub(V.xor(size, sign), sign));
      if (!inPlanes) return size;
      return V.or(V.min16(size, V.or(V.splat16(d, 4), V.and(size, V.splat16(d, 3)))), V.and(sign, V.splat16(d, 128)));
    };
    const centered = V.sub(weigh(for04, 0), V.withLane(V.splat32(d, 0), 0, (64 * 128) << 15));
    const upper = V.unzip64(V.pack16(quantize(centered, weigh(for04, 8), 0), quantize(weigh(for26, 4), weigh(for26, 12), 16)));
    const lower = V.unzip64(V.pack16(quantize(odd(1), odd(3), 32), quantize(odd(5), odd(7), 48)));
    const ordered = (at: 0 | 32): U8<256> => {
      const from = (pair: U8<256>, nth: u8): U8<256> => V.shuffle(pair, V.load(d, zigzag, 64 * (nth & 3) + at));
      const some = V.or(from(V.evenBlocks(upper, upper), 0), from(V.oddBlocks(upper, upper), 1));
      return V.or(some, V.or(from(V.evenBlocks(lower, lower), 2), from(V.oddBlocks(lower, lower), 3)));
    };
    const low = ordered(0), high = ordered(32);
    const plane = (shift: u8): u64 =>
      V.topBits(V.as8(V.shl(V.as16(low), shift))) | wrapU64(V.topBits(V.as8(V.shl(V.as16(high), shift))) << 32n);
    if (!inPlanes) masks[i] = (V.equalBits(low, V.splat8(d, 0)) | wrapU64(V.equalBits(high, V.splat8(d, 0)) << 32n)) ^ 0xffffffffffffffffn;
    else for (const k of [0, 1, 2, 3] as const) masks[4 * i + k] = plane(k === 3 ? 0 : 7 - k);
  }
}

/** Two blocks at a time, one in either half until they are quantized */
function forwardWidest<P extends Exact<boolean>>(
  d: Widest,
  inPlanes: P,
  { across, down, atOnce }: Forward,
  samples: Uint8Array,
  stride: u32,
  count: u32,
  divisors: Uint16Array,
  blocks: Int16Array,
  masks: BigUint64Array,
): void {
  requires(divisors.length >= 192);
  const narrow = V.at256(d), sign = V.join(narrow, V.splat8(V.at128(d), 1), V.as8(V.splat16(V.at128(d), 0xff01)));
  const order = (first: u32): U8<512> => V.as8(V.join(d, V.splat32(narrow, first), V.splat32(narrow, first + 0x08080808)));
  const twice = (at: u8): U16<512> => V.join(d, V.load(narrow, across, at), V.load(narrow, across, at));
  const signs = V.join(d, sign, sign), outerOrder = order(0x06010700), innerOrder = order(0x04030502), outer = twice(0), inner = twice(16);
  const half = V.splat32(d, 1 << 14), less = V.withLane(V.low(half), 0, ((1 << 14) - ((64 * 128) << 15)) >>> 0);
  const centered = V.join(d, less, less), zigzag = V.load(d, atOnce, 0), uppers = V.load(d, UPPER_HALVES, 0), zero = V.splat16(d, 0);
  const pairUp = (first: U32<512>, second: U32<512>, shift: u8): U16<512> =>
    V.as16(V.choose(V.splat32(d, 0xffff), V.shr(first, shift), V.shl(second, 16 - shift)));
  for (let i = 0; i < count; i += 2) {
    const row = (y: u8): U32<512> => {
      const bytes = V.loadBlock(d, samples, y * stride + 8 * i);
      const sums = (order: U8<512>): U16<512> => V.mulAdd8(V.shuffle(bytes, order), signs);
      return V.dot16(d, V.dot16(d, V.splat32(d, 1 << 10), sums(outerOrder), outer), sums(innerOrder), inner);
    };
    const r01 = pairUp(row(0), row(1), 11), r76 = pairUp(row(7), row(6), 11);
    const r32 = pairUp(row(3), row(2), 11), r45 = pairUp(row(4), row(5), 11);
    const sums01 = V.add(r01, r76), sums32 = V.add(r32, r45), less01 = V.sub(r01, r76), less32 = V.sub(r32, r45);
    const for04 = V.add(sums01, sums32), for26 = V.sub(sums01, sums32);
    const weigh = (sum: U32<512>, rows: U16<512>, at: Int<0, 15>): U32<512> =>
      V.dot16(d, sum, rows, V.as16(V.loadSplat32(d, down, 4 * at)));
    const odd = (k: Int<0, 7>): U32<512> => weigh(weigh(half, less01, 2 * k), less32, 2 * k + 1);
    const of04 = pairUp(weigh(centered, for04, 0), weigh(half, for04, 8), 15), of13 = pairUp(odd(1), odd(3), 15);
    const of26 = pairUp(weigh(half, for26, 4), weigh(half, for26, 12), 15), of57 = pairUp(odd(5), odd(7), 15);
    const finish = (nth: usize, even: U16<512>, odd: U16<512>): void => {
      "use inline";
      const block = blockAt(blocks, nth);
      const quantize = (value: U16<512>, at: 0 | 32): U16<512> => {
        const sign = V.shrSigned(value, 15), rounded = V.add(V.magnitude16(value), V.load(d, divisors, at));
        const size = V.mulHigh16(V.mulHigh16(rounded, V.load(d, divisors, 64 + at)), V.load(d, divisors, 128 + at));
        V.store(block, at, V.sub(V.xor(size, sign), sign));
        if (!inPlanes) return size;
        return V.or(V.min16(size, V.or(V.splat16(d, 4), V.and(size, V.splat16(d, 3)))), V.and(sign, V.splat16(d, 128)));
      };
      const ordered = V.permute8(d, V.pack16(quantize(even, 0), quantize(odd, 32)), zigzag);
      if (!inPlanes) masks[nth] = V.equalBits(ordered, V.as8(zero)) ^ 0xffffffffffffffffn;
      else for (const k of [0, 1, 2, 3] as const) masks[4 * nth + k] = V.topBits(V.as8(V.shl(V.as16(ordered), k === 3 ? 0 : 7 - k)));
    };
    const second = (a: U16<512>, b: U16<512>): U16<512> => V.as16(V.permute32x2(d, V.as32(a), V.as32(b), uppers));
    finish(i, V.join(d, V.low(of04), V.low(of26)), V.join(d, V.low(of13), V.low(of57)));
    if (i + 1 < count) finish(i + 1, second(of04, of26), second(of13, of57));
  }
}

function forwardPlainly(
  basis: Basis,
  samples: Uint8Array,
  stride: u32,
  divisors: Uint16Array,
  block: Int16Array,
  masks: BigUint64Array,
): void {
  const rows: Inline<Int16Array, 64> = new Int16Array(64);
  const coefficient = (k: u8, sample: (i: u8) => i16): i32 => {
    let sum: i32 = 0;
    for (let i = 0; i < 4; i++) sum += basis.weight(i, k) * (k % 2 === 0 ? sample(i) + sample(7 - i) : sample(i) - sample(7 - i));
    return sum;
  };
  for (let y = 0; y < 8; y++) for (let k = 0; k < 8; k++) rows[8 * y + k] = (coefficient(k, x => samples[y * stride + x]) + 1024) >> 11;
  for (let x = 0; x < 8; x++)
    for (let k = 0; k < 8; k++)
      block[ROWS[k] + COLUMNS[x]] = ((coefficient(k, y => rows[8 * y + x]) + 16384) >> 15) - (x + k === 0 ? 8192 : 0);
  masks.fill(0n);
  for (let k = 0; k < 64; k++) {
    const at = placeOf(k), value = block[at], bit = wrapU64(1n << u64(k));
    const size = ((((Math.abs(value) + divisors[at]) * divisors[64 + at]) >>> 16) * divisors[128 + at]) >>> 16;
    block[at] = value < 0 ? 0 - size : size;
    if (masks.length === 1 ? size !== 0 : (size & 1) !== 0) masks[0] |= bit;
    if (masks.length === 1) continue;
    if ((size & 2) !== 0) masks[1] |= bit;
    if (size > 3) masks[2] |= bit;
    if (value < 0) masks[3] |= bit;
  }
}

/**
 * A bit for each coefficient in zigzag order: whether it is nonzero or, in four masks, bit 0 and 1 of its size, the higher ones, and its
 * sign. It may read the samples of one more block.
 */
export function forwardTransform(
  samples: Uint8Array,
  stride: u32,
  count: u32,
  divisors: Divisors,
  blocks: Int16Array,
  masks: BigUint64Array,
  inPlanes: boolean,
): void {
  const tables = (forward ??= new Forward()), widest = V.simd512(), d = V.simd256(), each = inPlanes ? 4 : 1;
  if (widest !== null && inPlanes) forwardWidest(widest, true, tables, samples, stride, count, divisors, blocks, masks);
  else if (widest !== null) forwardWidest(widest, false, tables, samples, stride, count, divisors, blocks, masks);
  else if (d !== null && inPlanes) forwardWide(d, true, tables, samples, stride, count, divisors, blocks, masks);
  else if (d !== null) forwardWide(d, false, tables, samples, stride, count, divisors, blocks, masks);
  else {
    for (let i = 0; i < count; i++)
      forwardPlainly(tables.basis, samples.subarray(8 * i), stride, divisors, blockAt(blocks, i), masks.subarray(each * i, each * (i + 1)));
  }
}
