"use dough";
"use on demand";
// RGBA to YUV 4:2:0 in macroblocks, from webp/lossy/encoder/picture.rs and highway_webp_encoder.cpp
import * as V from "dough";
import { load32, requires, store32 } from "dough";
import type { Cpu } from "dough";
import { roomToFill } from "../../picture.ts";
import type { Picture } from "../../picture.ts";

/** 16 blocks of luma, 4 of U and 4 of V, each by column */
export const MACROBLOCK = 384;
const K = 0x80;
/** `(i / 255) ** 0.8 * 4095` */
const TO_LINEAR = new Uint32Array([
  0, 49, 85, 117, 147, 176, 204, 231, 257, 282, 307, 331, 355, 379, 402, 425, 447, 469, 491, 513, 534, 556, 577, 598, 618, 639, 659, 679,
  699, 719, 739, 759, 778, 798, 817, 836, 855, 874, 893, 912, 930, 949, 967, 986, 1004, 1022, 1040, 1059, 1077, 1094, 1112, 1130, 1148,
  1165, 1183, 1200, 1218, 1235, 1252, 1270, 1287, 1304, 1321, 1338, 1355, 1372, 1389, 1406, 1422, 1439, 1456, 1472, 1489, 1505, 1522,
  1538, 1555, 1571, 1587, 1604, 1620, 1636, 1652, 1668, 1684, 1700, 1716, 1732, 1748, 1764, 1780, 1796, 1812, 1827, 1843, 1859, 1874,
  1890, 1905, 1921, 1937, 1952, 1967, 1983, 1998, 2014, 2029, 2044, 2059, 2075, 2090, 2105, 2120, 2135, 2151, 2166, 2181, 2196, 2211,
  2226, 2241, 2256, 2270, 2285, 2300, 2315, 2330, 2345, 2359, 2374, 2389, 2403, 2418, 2433, 2447, 2462, 2477, 2491, 2506, 2520, 2535,
  2549, 2564, 2578, 2592, 2607, 2621, 2636, 2650, 2664, 2679, 2693, 2707, 2721, 2736, 2750, 2764, 2778, 2792, 2806, 2820, 2835, 2849,
  2863, 2877, 2891, 2905, 2919, 2933, 2947, 2961, 2975, 2988, 3002, 3016, 3030, 3044, 3058, 3072, 3085, 3099, 3113, 3127, 3140, 3154,
  3168, 3182, 3195, 3209, 3222, 3236, 3250, 3263, 3277, 3291, 3304, 3318, 3331, 3345, 3358, 3372, 3385, 3399, 3412, 3426, 3439, 3452,
  3466, 3479, 3493, 3506, 3519, 3533, 3546, 3559, 3573, 3586, 3599, 3612, 3626, 3639, 3652, 3665, 3678, 3692, 3705, 3718, 3731, 3744,
  3757, 3771, 3784, 3797, 3810, 3823, 3836, 3849, 3862, 3875, 3888, 3901, 3914, 3927, 3940, 3953, 3966, 3979, 3992, 4005, 4018, 4031,
  4044, 4056, 4069, 4082, 4095,
]);
/** `(i * 128 / 4095) ** 1.25 * 255`, then the differences to the next */
const TO_GAMMA = new Uint8Array([
  0, 3, 8, 13, 19, 25, 31, 38, 45, 52, 60, 67, 75, 83, 91, 99, 107, 116, 124, 133, 142, 151, 160, 169, 178, 187, 197, 206, 216, 226, 235,
  245, 3, 5, 5, 6, 6, 6, 7, 7, 7, 8, 7, 8, 8, 8, 8, 8, 9, 8, 9, 9, 9, 9, 9, 9, 9, 10, 9, 10, 10, 9, 10, 10,
]);

/** By red, green or blue, row in the upper or lower half, the half and column: 4 times the average of the pixels of a sample of chroma */
type Sums = Inline<Uint16Array, 192>;

/** The lowest six bits of each of `TO_LINEAR`, then the other six */
const PARTS = new Uint8Array(Array.from({ length: 512 }, (_, i) => (i < 256 ? TO_LINEAR[i] & 63 : TO_LINEAR[i - 256] >> 6)));
/** Of two rows of 16 pixels the four that make a sample of chroma: for red and green, then for blue */
const SQUARES =
  new Uint8Array(Array.from({ length: 128 }, (_, i) => 8 * ((i >> 2) & 7) + 4 * (i & 1) + 32 * (i & 2) + Math.min(i >> 5, 2)));

function averageInLanes(d: Cpu<512, "avx512">, from: Uint8Array, stride: u32, sums: Sums): void {
  requires(PARTS.length >= 512 && SQUARES.length >= 128);
  const sumsOf = (v: u8x64): u32x16 => {
    const isHigh = V.topBits(v), part = (at: u16): u8x64 => V.load(d, PARTS, at);
    const find = (at: u16): u8x64 =>
      V.chooseBits(d, isHigh, V.permute8x2(d, part(at + 128), part(at + 192), v), V.permute8x2(d, part(at), part(at + 64), v));
    return V.dot8(d, V.dot8(d, V.splat32(d, 0), find(0), V.splat8(d, 1)), find(256), V.splat8(d, 64));
  };
  for (let y = 0; y < 4; y++) {
    const squares = (half: u8, at: u8): u8x64 => {
      const row = (2 * y + 8 * half) * stride;
      return V.permute8x2(d, V.load(d, from, row), V.load(d, from, row + stride), V.load(d, SQUARES, at));
    };
    const redGreen = V.unzip64(V.pack32(sumsOf(squares(0, 0)), sumsOf(squares(1, 0))));
    const blue = sumsOf(V.as8(V.chooseBits(d, 0xf0n, V.as64(squares(1, 64)), V.as64(squares(0, 64)))));
    V.store(sums, 16 * y, V.low(V.evenBlocks(redGreen, redGreen)));
    V.store(sums, 64 + 16 * y, V.low(V.oddBlocks(redGreen, redGreen)));
    V.store(sums, 128 + 16 * y, V.low(V.unzip64(V.pack32(blue, blue))));
  }
}

function average(from: Uint8Array, stride: u32, isTranslucent: boolean, sums: Sums): void {
  "use inline";
  for (let y = 0; y < 8; y++) {
    const upper = from.subarray(2 * y * stride, 2 * y * stride + 64);
    const lower = from.subarray((2 * y + 1) * stride, (2 * y + 1) * stride + 64);
    requires(upper.length >= 64 && lower.length >= 64 && TO_LINEAR.length >= 256);
    for (let x = 0; x < 8; x++) {
      const a = load32(upper, 8 * x), b = load32(upper, 8 * x + 4), c = load32(lower, 8 * x), e = load32(lower, 8 * x + 4);
      const alpha = isTranslucent ? (a >>> 24) + (b >>> 24) + (c >>> 24) + (e >>> 24) : 0, isPlain = alpha === 0 || alpha === 1020;
      for (const i of [0, 1, 2] as const) {
        const linear = (p: u32): u32 => TO_LINEAR[(p >>> (8 * i)) & 255], weighted = (p: u32): i32 => Math.imul(linear(p), p >>> 24);
        sums[64 * i + 16 * (y & 3) + 8 * (y >> 2) + x] = isPlain
          ? (((linear(a) + linear(b)) | 0) + ((linear(c) + linear(e)) | 0)) | 0
          : Math.imul(weighted(a) + weighted(b) + weighted(c) + weighted(e), Math.trunc(524288 / alpha)) >>> 17;
      }
    }
  }
}

function convert<W extends Width>(d: Cpu<W>, from: Uint8Array, stride: u32, sums: Sums, out: Uint8Array): void {
  requires(out.length >= MACROBLOCK);
  const pair = (a: i16, b: i16): U16<W> => V.as16(V.splat32(d, ((a & 0xffff) | (b << 16)) >>> 0)), step = d.bytes >> 4;
  const greens = V.repeat(d, V.u8x16(1, K, 1, K, 5, K, 5, K, 9, K, 9, K, 13, K, 13, K));
  const byColumn = V.repeat(d, V.u8x16(0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15));
  for (let block = 0; block < 16; block += step) {
    const row = (y: u8): U32<W> => {
      const rgba = V.load(d, from, ((block >> 2) * 4 + y) * stride + 16 * (block & 3));
      const redBlue = V.mulAdd16(V.and(V.as16(rgba), V.splat16(d, 255)), pair(16839, 6420));
      return V.shr(V.add(V.add(redBlue, V.mulAdd16(V.as16(V.shuffle(rgba, greens)), pair(16529, 16530))), V.splat32(d, 0x108000)), 16);
    };
    V.store(out, 16 * block, V.shuffle(V.pack16(V.pack32(row(0), row(1)), V.pack32(row(2), row(3))), byColumn));
  }
  const offset = V.splat16(d, (128 << 4) + 8);
  for (let half = 0; half < 2; half += step) {
    const color = (i: u8, y: u8): U16<W> => {
      const sum = V.load(d, sums, 64 * i + 16 * y + 8 * half), index = V.or(V.as8(V.shr(sum, 9)), V.as8(V.splat16(d, 0xc000)));
      const find = (at: u8): U16<W> => {
        const low = V.shuffle(V.loadBlock(d, TO_GAMMA, at), V.addSaturated(index, V.splat8(d, 0x70)));
        return V.as16(V.or(low, V.shuffle(V.loadBlock(d, TO_GAMMA, at + 16), V.sub(index, V.splat8(d, 16)))));
      };
      return V.add(V.shl(find(0), 2), V.shr(V.add(V.mul(find(32), V.and(sum, V.splat16(d, 511))), V.splat16(d, 64)), 7));
    };
    let u = V.splat16(d, 0), v = u, u01 = u, v01 = u;
    for (const y of [0, 1, 2, 3] as const) {
      const r = color(0, y), g = color(1, y), b = color(2, y);
      const mixed = (rg: U16<W>, more: U16<W>): U16<W> => {
        const some = (x: U16<W>, z: U16<W>): U32<W> => V.shr(V.add(V.mulAdd16(x, rg), V.mulAdd16(z, more)), 18);
        return V.shl(V.pack32(some(V.zipLow(r, g), V.zipLow(b, offset)), some(V.zipHigh(r, g), V.zipHigh(b, offset))), 8 * (y & 1));
      };
      if (y === 2) [u01, v01, u, v] = [u, v, V.splat16(d, 0), V.splat16(d, 0)];
      u = V.or(u, mixed(pair(-9719, -19081), pair(28800, 16384)));
      v = V.or(v, mixed(pair(28800, -24116), pair(-4684, 16384)));
    }
    const store = (rows01: U16<W>, rows23: U16<W>, at: u16): void => {
      const left = V.as8(V.zipLow(rows01, rows23)), right = V.as8(V.zipHigh(rows01, rows23));
      V.store(out, at, d.bytes > 16 ? V.evenBlocks(left, right) : left);
      V.store(out, at + d.bytes, d.bytes > 16 ? V.oddBlocks(left, right) : right);
    };
    store(u01, u, 256 + 32 * half);
    store(v01, v, 320 + 32 * half);
  }
}

function placeOf(x: u8, y: u8, side: u8): u16 {
  return 16 * ((y >> 2) * (side >> 2) + (x >> 2)) + 4 * (x & 3) + (y & 3);
}

function repeatEdges(plane: Uint8Array, side: u8, columns: u8, rows: u8): void {
  for (let x = 0; x < side; x++)
    for (let y = x < columns ? rows : 0; y < side; y++)
      plane[placeOf(x, y, side)] = plane[placeOf(Math.min(x, columns - 1) & 15, Math.min(y, rows - 1) & 15, side)];
}

/** What cannot be seen is made cheap to store. `runs` has Y, U and V of the transparent squares to the left, above a bit that says so. */
function flattenTransparent(
  samples: Uint8Array, from: Uint8Array, stride: u32, columns: u8, rows: u8, runs: Uint32Array, isClear: boolean,
): void {
  for (let square = 0; square < 4; square++) {
    const left = 8 * (square & 1), top = 8 * (square >> 1), half = square >> 1;
    const each = (visit: (at: u16, isVisible: boolean) => void, isNeeded: boolean = true): void => {
      for (let y = top; y < top + 8 && isNeeded; y++)
        for (let x = left; x < left + 8; x++) visit(placeOf(x, y, 16), x < columns && y < rows && from[y * stride + 4 * x + 3] !== 0);
    };
    let sum = 0, count = 0;
    each((at, isVisible) => {
      if (isVisible) [sum, count] = [sum + samples[at], count + 1];
    }, !isClear);
    if (count > 0) {
      runs[half] = 0;
      each((at, isVisible) => {
        if (!isVisible) samples[at] = Math.trunc(sum / Math.max(count, 1));
      });
    } else if (left + 8 <= columns && top + 8 <= rows) {
      const u = 256 + 16 * square, v = u + 64;
      if (runs[half] === 0) runs[half] = 1 | (samples[placeOf(left, top, 16)] << 8) | (samples[u] << 16) | (samples[v] << 24);
      for (const start of [placeOf(left, top, 16), placeOf(left, top + 4, 16)]) samples.fill((runs[half] >>> 8) & 255, start, start + 32);
      samples.fill((runs[half] >>> 16) & 255, u, u + 16);
      samples.fill(runs[half] >>> 24, v, v + 16);
    }
  }
}

/** Whether `make` is zero everywhere in the rows of 64 bytes */
function isZeroAllOver<W extends Width>(d: Cpu<W>, rows: u8, stride: u32, make: (at: int) => U8<W>): boolean {
  "use inline";
  for (let y = 0; y < rows; y++) {
    let found = make(y * stride);
    for (let x = d.bytes; x < 64; x += d.bytes) found = V.or(found, make(y * stride + x));
    if (!V.isZero(found)) return false;
  }
  return true;
}

function cut<W extends Width>(
  d: Cpu<W>,
  { rgba, width, height }: Picture,
  hasAlpha: boolean,
  out: Uint8Array,
  averageOpaque: (from: Uint8Array, stride: u32, sums: Sums) => void,
): void {
  const padded = new Uint8Array(1024), converted = new Uint8Array(MACROBLOCK), runs = new Uint32Array(2), sums: Sums = new Uint16Array(192);
  const alphas = V.as8(V.splat32(d, 0xff000000));
  let at = 0;
  for (let top = 0; top < height; top += 16) {
    const rows = Math.min(height - top, 16), band = rgba.subarray(4 * width * top);
    runs.fill(0);
    for (let x = 0; x < width; x += 16, at += MACROBLOCK) {
      const columns = Math.min(width - x, 16), isWhole = columns === 16 && rows === 16;
      for (let i = 0; i < 256 && !isWhole; i++)
        store32(padded, 4 * i, load32(band, 4 * (Math.min(i >> 4, rows - 1) * width + x + Math.min(i & 15, columns - 1))));
      const from = isWhole ? band.subarray(4 * x) : padded.subarray(0), stride = isWhole ? 4 * width : 64;
      const isTranslucent = hasAlpha && !isZeroAllOver(d, 16, stride, i => V.andNot(alphas, V.load(d, from, i)));
      const isClear = isTranslucent && isZeroAllOver(d, 16, stride, i => V.and(alphas, V.load(d, from, i)));
      const clear = (i: int): U8<W> => V.as8(V.eq(V.as32(V.and(alphas, V.load(d, from, i))), V.splat32(d, 0)));
      const left = band.subarray(Math.max(4 * x - 64, 0));
      if (x === 0 || columns < 16 || !isZeroAllOver(d, rows, 4 * width, i => V.xor(V.load(d, left, i), V.load(d, left, i + 64)))) {
        if (isTranslucent && !isClear) average(from, stride, true, sums);
        else averageOpaque(from, stride, sums);
        convert(d, from, stride, sums, converted);
      }
      const samples = out.subarray(at, at + MACROBLOCK);
      samples.set(converted);
      if (isTranslucent && !(isWhole && isZeroAllOver(d, 16, stride, clear)))
        flattenTransparent(samples, from, stride, columns, rows, runs, isClear);
      else runs.fill(0);
      if (isWhole) continue;
      repeatEdges(samples, 16, columns, rows);
      repeatEdges(samples.subarray(256), 8, (columns + 1) >> 1, (rows + 1) >> 1);
      repeatEdges(samples.subarray(320), 8, (columns + 1) >> 1, (rows + 1) >> 1);
    }
  }
}

/** By row. Those that reach beyond the picture repeat its last column and row. */
export function macroblocksOf(picture: Picture, hasAlpha: boolean): Uint8Array {
  const out = roomToFill(MACROBLOCK * ((picture.width + 15) >>> 4) * ((picture.height + 15) >>> 4));
  const wide = V.simd256(), widest = V.simd512();
  const oneByOne = (from: Uint8Array, stride: u32, sums: Sums): void => average(from, stride, false, sums);
  if (widest !== null) cut(V.at256(widest), picture, hasAlpha, out, (from, stride, sums) => averageInLanes(widest, from, stride, sums));
  else if (wide !== null) cut(wide, picture, hasAlpha, out, oneByOne);
  else cut(V.simd128(), picture, hasAlpha, out, oneByOne);
  return out;
}
