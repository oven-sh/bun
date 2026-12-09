"use dough";
"use on demand";
// The conversions of colors of jsc/bindings/highway_jpeg.cpp
import * as V from "dough";
import { store64 } from "dough";
import type { Cpu } from "dough";

/** Rows are read and written in groups of so many pixels. */
export const GROUP = 64;

/**
 * For vectors of 1, 2 and 4 blocks. Block `j` has the pixels that come out as block `j` of four vectors. Where each four of them are, and
 * for the first half of them where the two samples of chroma are that they lie between.
 */
const FOURS = new Uint32Array(28), BETWEEN = new Uint8Array(112);
for (const blocks of [1, 2, 4] as const) {
  for (let i = 0; i < 4 * blocks; i++) FOURS[4 * (blocks - 1) + i] = blocks * (i & 3) + (i >> 2);
  for (let i = 0; i < 16 * blocks; i++) {
    const pixel = 4 * (blocks * ((i >> 3) & 1) + (i >> 4)) + ((i >> 1) & 3);
    BETWEEN[16 * (blocks - 1) + i] = ((pixel + 1) >> 1) + (i & 1);
  }
}

function pairs<W extends Width>(d: Cpu<W>, even: i16, odd: i16): U16<W> {
  "use inline";
  return V.as16(V.splat32(d, ((even & 0xffff) | (odd << 16)) >>> 0));
}

/** Eight of the sixteen values of each block in either */
type Widened<W extends Width> = [U16<W>, U16<W>];

function convert<W extends Width, S extends Exact<int>>(
  d: Cpu<W>,
  luma: Uint8Array,
  blueNear: Uint8Array,
  blueFar: Uint8Array,
  redNear: Uint8Array,
  redFar: Uint8Array,
  share: S,
  width: u32,
  out: Uint8Array,
): void {
  const wide = V.withAvx2(d), widest = V.withAvx512(d), zero = V.splat8(d, 0), opaque = V.splat8(d, 255);
  const fours = V.load(d, FOURS, (d.bytes >> 2) - 4), between = V.load(d, BETWEEN, d.bytes - 16);
  const widened = (row: Uint8Array, x: int): Widened<W> => {
    const given = V.load(d, row, x), bytes = wide !== null && d.bytes > 16 ? V.as8(V.permute32(wide, V.as32(given), fours)) : given;
    return [V.as16(V.zipLow(bytes, zero)), V.as16(V.zipHigh(bytes, zero))];
  };
  /** For each sample from `at + 1` on: `3 * sample + before`, then `3 * sample + after` */
  const blended = (row: Uint8Array, at: int, weights: u32): U16<W> => {
    const isWidest = widest !== null && d.bytes === 64;
    const bytes = isWidest ? V.permute8(widest, V.load(d, row, at), between) : V.shuffle(V.loadBlock(d, row, at), between);
    return V.mulAdd8(bytes, V.as8(V.splat32(d, weights)));
  };
  /** Less 128 */
  const chroma = (near: Uint8Array, far: Uint8Array, x: usize): Widened<W> => {
    const half = (at: int): U16<W> =>
      share === 2
        ? V.shrSigned(V.add(blended(near, at, 0x01030301), pairs(d, 1 - 512, 2 - 512)), 2)
        : V.shrSigned(V.add(V.add(blended(near, at, 0x03090903), blended(far, at, 0x01030301)), pairs(d, 8 - 2048, 7 - 2048)), 4);
    if (share > 1) return [half(x >>> 1), half((x >>> 1) + (d.bytes >> 2))];
    const [low, high] = widened(near, x);
    return [V.sub(low, V.splat16(d, 128)), V.sub(high, V.splat16(d, 128))];
  };
  /** These give the results of jdcolor.c for all samples. */
  const other = (y: U16<W>, c: U16<W>, weight: u16): U16<W> => V.add(V.add(y, c), V.mulRounded16(c, V.splat16(d, weight)));
  const green = (y: U16<W>, cb: U16<W>, cr: U16<W>): U16<W> => {
    const weigh = (both: U16<W>): U32<W> => V.shrSigned(V.add(V.mulAdd16(both, pairs(d, -11277, -23401)), V.splat32(d, 1 << 14)), 15);
    return V.add(y, V.packSigned32(weigh(V.zipLow(cb, cr)), weigh(V.zipHigh(cb, cr))));
  };
  for (let x = 0; x < width; x += d.bytes) {
    const [y0, y1] = widened(luma, x), [cb0, cb1] = chroma(blueNear, blueFar, x), [cr0, cr1] = chroma(redNear, redFar, x);
    const r = V.pack16(other(y0, cr0, 13174), other(y1, cr1, 13174)), g = V.pack16(green(y0, cb0, cr0), green(y1, cb1, cr1));
    const b = V.pack16(other(y0, cb0, 25298), other(y1, cb1, 25298));
    const rgLow = V.as16(V.zipLow(r, g)), rgHigh = V.as16(V.zipHigh(r, g));
    const baLow = V.as16(V.zipLow(b, opaque)), baHigh = V.as16(V.zipHigh(b, opaque));
    V.store(out, 4 * x, V.as8(V.zipLow(rgLow, baLow)));
    V.store(out, 4 * x + d.bytes, V.as8(V.zipHigh(rgLow, baLow)));
    V.store(out, 4 * x + 2 * d.bytes, V.as8(V.zipLow(rgHigh, baHigh)));
    V.store(out, 4 * x + 3 * d.bytes, V.as8(V.zipHigh(rgHigh, baHigh)));
  }
}

/** `share` pixels have one sample of chroma. If it is more than one, the rows start one sample early. */
export function yccToRgba(
  luma: Uint8Array,
  blueNear: Uint8Array,
  blueFar: Uint8Array,
  redNear: Uint8Array,
  redFar: Uint8Array,
  share: 1 | 2 | 4,
  width: u32,
  out: Uint8Array,
): void {
  V.widest(d => {
    if (share === 1) convert(d, luma, blueNear, blueFar, redNear, redFar, 1, width, out);
    else if (share === 2) convert(d, luma, blueNear, blueFar, redNear, redFar, 2, width, out);
    else convert(d, luma, blueNear, blueFar, redNear, redFar, 4, width, out);
  });
}

/** Of what has been packed from four vectors of 32-bit lanes */
function inOrder<W extends Width>(d: Cpu<W>, packed: U8<W>): U8<W> {
  "use inline";
  return d.bytes === 16 ? packed : V.as8(V.pick32(V.as32(V.unzip64(packed)), 0, 2, 1, 3));
}

function twoGreens<W extends Width>(d: Cpu<W>): U8<W> {
  "use inline";
  return V.inEachBlock(d, 1, 128, 1, 128, 5, 128, 5, 128, 9, 128, 9, 128, 13, 128, 13, 128);
}

function split<W extends Width>(
  d: Cpu<W>,
  upper: Uint8Array,
  lower: Uint8Array,
  width: u32,
  luma: Uint8Array,
  lumaStride: u32,
  cb: Uint8Array,
  cr: Uint8Array,
): void {
  const greens = twoGreens(d);
  /** Luma, and Cb below Cr */
  const parts = (rgba: Uint8Array, at: int): [U32<W>, U32<W>] => {
    const pixels = V.as32(V.load(d, rgba, at));
    const rb = V.as16(V.and(pixels, V.splat32(d, 0x00ff00ff))), g = V.as16(V.shuffle(V.as8(pixels), greens));
    const weigh = (red: i16, blue: i16, green: i16): U32<W> =>
      V.add(V.mulAdd16(rb, pairs(d, red, blue)), V.mulAdd16(g, pairs(d, green, 0)));
    const bias = V.splat32(d, (128 << 16) + 32767);
    const y = V.add(V.mulAdd16(rb, pairs(d, 19595, 7471)), V.mulAdd16(g, V.splat16(d, 19235)));
    const blue = V.shr(V.sub(bias, weigh(11059, -32768, 21709)), 16), red = V.sub(bias, weigh(-32768, 5329, 27439));
    return [V.shr(V.add(y, V.splat32(d, 32768)), 16), V.or(blue, V.and(red, V.splat32(d, 0xffff0000)))];
  };
  const average = (a: U32<W>, b: U32<W>): U16<W> => {
    const x = V.as64(V.pick32(a, 0, 2, 1, 3)), y = V.as64(V.pick32(b, 0, 2, 1, 3));
    return V.shr(V.add(V.add(V.as16(V.zipLow(x, y)), V.as16(V.zipHigh(x, y))), V.as16(V.splat64(d, 0x0002000200010001n))), 2);
  };
  for (let x = 0; x < width; x += d.bytes) {
    const row = (rgba: Uint8Array, at: int): [U32<W>, U32<W>, U32<W>, U32<W>] => {
      "use inline";
      const [y0, c0] = parts(rgba, 4 * x), [y1, c1] = parts(rgba, 4 * x + d.bytes);
      const [y2, c2] = parts(rgba, 4 * x + 2 * d.bytes), [y3, c3] = parts(rgba, 4 * x + 3 * d.bytes);
      V.store(luma, at, inOrder(d, V.pack16(V.pack32(y0, y1), V.pack32(y2, y3))));
      return [c0, c1, c2, c3];
    };
    const [a0, a1, a2, a3] = row(upper, x), [b0, b1, b2, b3] = row(lower, lumaStride + x);
    const both = inOrder(d, V.pack16(average(V.add(a0, b0), V.add(a1, b1)), average(V.add(a2, b2), V.add(a3, b3))));
    const apart = V.as64(V.shuffle(both, V.inEachBlock(d, 0, 2, 4, 6, 8, 10, 12, 14, 1, 3, 5, 7, 9, 11, 13, 15)));
    store64(cb, x >>> 1, V.lane(apart, 0));
    store64(cr, x >>> 1, V.lane(apart, 1));
    if (d.bytes === 16) continue;
    store64(cb, (x >>> 1) + 8, V.lane(apart, 2));
    store64(cr, (x >>> 1) + 8, V.lane(apart, 3));
  }
}

/** In two vectors: the third byte of each lane. In two that have even and odd pixels added: Cb, then Cr. */
const LUMAS = new Uint8Array(64), CHROMAS = new Uint8Array(64);
for (let i = 0; i < 64; i++) {
  LUMAS[i] = (4 * i + 2) & 127;
  CHROMAS[i] = 64 * ((i >> 4) & 1) + 16 * ((i >> 1) & 3) + 8 * ((i >> 3) & 1) + 4 * (i & 1) + 2 * (i >> 5);
}

function splitWidest(
  d: Cpu<512, "avx512">,
  upper: Uint8Array,
  lower: Uint8Array,
  width: u32,
  luma: Uint8Array,
  lumaStride: u32,
  cb: Uint8Array,
  cr: Uint8Array,
): void {
  const greens = twoGreens(d), lumas = V.load(d, LUMAS, 0), chromas = V.load(d, CHROMAS, 0);
  /** Luma in the upper half, and the complements of Cb below Cr */
  const parts = (rgba: Uint8Array, at: int): [U8<512>, U16<512>] => {
    const pixels = V.load(d, rgba, at), rb = V.and(V.as16(pixels), V.splat16(d, 255)), g = V.as16(V.shuffle(pixels, greens));
    const weigh = (bias: u32, red: i16, blue: i16, green: i16, more: i16): U32<512> =>
      V.dot16(d, V.dot16(d, V.splat32(d, bias), rb, pairs(d, red, blue)), g, pairs(d, green, more));
    const blue = weigh(0xff7f8000, 11059, -32768, 21709, 0), red = weigh(0xff7f8000, -32768, 5329, 27439, 0);
    return [V.as8(weigh(32768, 19595, 7471, 19235, 19235)), V.as16(V.choose(V.splat32(d, 0xffff), V.shr(blue, 16), red))];
  };
  /** Of 32 pixels in either row */
  const averages = (x: int): U8<512> => {
    "use inline";
    const [y0, a] = parts(upper, 4 * x), [y1, b] = parts(upper, 4 * x + 64);
    const [y2, c] = parts(lower, 4 * x), [y3, e] = parts(lower, 4 * x + 64);
    V.store(luma, x, V.low(V.permute8x2(d, y0, y1, lumas)));
    V.store(luma, lumaStride + x, V.low(V.permute8x2(d, y2, y3, lumas)));
    const left = V.as32(V.add(a, c)), right = V.as32(V.add(b, e));
    const sums = V.add(V.as16(V.evens32(left, right)), V.as16(V.odds32(left, right)));
    return V.as8(V.shr(V.sub(V.as16(V.splat64(d, 0xfffefffefffdfffdn)), sums), 2));
  };
  for (let x = 0; x < width; x += 64) {
    const both = V.permute8x2(d, averages(x), averages(x + 32), chromas);
    V.store(cb, x >>> 1, V.low(both));
    V.store(cr, x >>> 1, V.high(both));
  }
}

/** Two rows of whole groups. A sample of chroma is the average of 2 by 2 pixels. */
export function rgbaToYcc(
  upper: Uint8Array,
  lower: Uint8Array,
  width: u32,
  luma: Uint8Array,
  lumaStride: u32,
  cb: Uint8Array,
  cr: Uint8Array,
): void {
  const widest = V.simd512(), wide = V.simd256();
  if (widest !== null) splitWidest(widest, upper, lower, width, luma, lumaStride, cb, cr);
  else if (wide !== null) split(wide, upper, lower, width, luma, lumaStride, cb, cr);
  else split(V.simd128(), upper, lower, width, luma, lumaStride, cb, cr);
}
