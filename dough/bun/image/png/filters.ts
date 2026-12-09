"use dough";
// The filters of scanlines, from jsc/bindings/highway_png.cpp
import * as V from "dough";
import { int, load64, store32, store64 } from "dough";
import type { Cpu } from "dough";
import { apart, averageDown, pixelAt } from "../lanes.ts";
import { fail } from "../picture.ts";

function up<W extends Width>(d: Cpu<W>, from: Uint8Array, row: Uint8Array, above: Uint8Array): void {
  let i = 0;
  for (; i + d.bytes <= row.length; i += d.bytes) V.store(row, i, V.add(V.load(d, from, i), V.load(d, above, i)));
  for (; i < row.length; i++) row[i] = from[i] + above[i];
}

/** How many bytes are touched for a pixel. What is too much makes way for the next one. */
function reachOf<K extends Exact<int>>(step: K): Int<1, 8> {
  "use inline";
  return step === 1 ? 1 : step === 4 ? 4 : 8;
}

function pixelIn<K extends Exact<int>>(step: K, bytes: Uint8Array, at: usize): u8x16 {
  "use inline";
  return step === 4 ? pixelAt(bytes, at) : V.as8(V.u64x2(load64(bytes, at), 0n));
}

function putPixel<K extends Exact<int>>(step: K, row: Uint8Array, at: usize, pixel: u8x16): void {
  "use inline";
  if (step === 4) store32(row, at, V.lane(V.as32(pixel), 0));
  else store64(row, at, V.lane(V.as64(pixel), 0));
}

function lastRepeated<K extends Exact<int>>(step: K, block: u8x16): u8x16 {
  "use inline";
  const d = V.simd128();
  if (step === 1) return V.shuffle(block, V.splat8(d, 15));
  if (step === 2) return V.shuffle(block, V.as8(V.splat16(d, 0x0f0e)));
  return step === 4 ? V.as8(V.pick32(V.as32(block), 3, 3, 3, 3)) : V.as8(V.pick32(V.as32(block), 2, 3, 2, 3));
}

/** For 16 bytes of whole pixels. It takes the one before them, repeated, and returns the last of them. */
function subOfBlock<K extends Exact<int>>(step: K, from: Uint8Array, row: Uint8Array, at: usize, before: u8x16): u8x16 {
  "use inline";
  const d = V.simd128(), zero = V.splat8(d, 0);
  let x = V.load(d, from, at);
  if (step === 1) x = V.add(x, V.slide(zero, x, 15));
  if (step <= 2) x = V.add(x, V.slide(zero, x, 14));
  if (step <= 4) x = V.add(x, V.slide(zero, x, 12));
  x = V.add(x, V.slide(zero, x, 8));
  V.store(row, at, V.add(x, before));
  return V.add(lastRepeated(step, x), before);
}

function byBytes(
  from: Uint8Array, row: Uint8Array, above: Uint8Array, step: Int<1, 8>, start: usize, predict: (a: u8, b: u8, c: u8) => u8,
): void {
  "use inline";
  for (let i = start; i < step && i < row.length; i++) row[i] = from[i] + predict(0, above[i], 0);
  for (let i = Math.max(start, step); i < row.length; i++) row[i] = from[i] + predict(row[i - step], above[i], above[i - step]);
}

function sub<K extends Exact<int>>(step: K, from: Uint8Array, row: Uint8Array, above: Uint8Array): void {
  let a = V.splat8(V.simd128(), 0), i = 0;
  if (step !== 6) for (; i + 16 <= row.length; i += 16) a = subOfBlock(step, from, row, i, a);
  else for (; i + 8 <= row.length; i += 6) putPixel(step, row, i, (a = V.add(a, pixelIn(step, from, i))));
  byBytes(from, row, above, step, i, (a, b, c) => a);
}

function average<K extends Exact<int>>(step: K, from: Uint8Array, row: Uint8Array, above: Uint8Array): void {
  const d = V.simd128();
  let a = V.splat8(d, 0), i = 0;
  if (step === 1) for (let left = 0; i < row.length; i++) row[i] = left = (from[i] + ((left + above[i]) >> 1)) & 255;
  for (; step !== 1 && i + reachOf(step) <= row.length; i += step)
    putPixel(step, row, i, (a = V.add(pixelIn(step, from, i), averageDown(d, a, pixelIn(step, above, i)))));
  byBytes(from, row, above, step, i, (a, b, c) => (a + b) >> 1);
}

function nearest(a: u8, b: u8, c: u8): u8 {
  "use inline";
  const threshold = 3 * c - b - a, low = Math.min(a, b), high = Math.max(a, b);
  return V.either(threshold > low, V.either(high > threshold, c, low), high) & 255;
}

/** How far it has got on the way to `end` */
function paethOf<K extends Exact<int>>(step: K, from: Uint8Array, row: Uint8Array, above: Uint8Array, start: usize, end: usize): usize {
  "use inline";
  let i = start;
  if (step === 1) {
    for (let a = i > 0 ? row[i - 1] : 0, c = i > 0 ? above[i - 1] : 0; i < end; c = above[i++])
      row[i] = a = (from[i] + nearest(a, above[i], c)) & 255;
    return i;
  }
  const add = (x: u16x8, y: u16x8): u16x8 => V.as16(V.add(V.as8(x), V.as8(y))), zero = V.splat16(V.simd128(), 0);
  let a = i > 0 ? V.widenLow8(pixelIn(step, row, i - step)) : zero, c = i > 0 ? V.widenLow8(pixelIn(step, above, i - step)) : zero;
  for (; i < end && i + reachOf(step) <= row.length; i += step) {
    const b = V.widenLow8(pixelIn(step, above, i)), x = V.widenLow8(pixelIn(step, from, i));
    const threshold = V.sub(V.sub(V.add(c, V.add(c, c)), b), a), low = V.min16(a, b), high = V.max16(a, b);
    a = V.choose(V.gtSigned(threshold, low), V.choose(V.gtSigned(high, threshold), add(x, c), add(x, low)), add(x, high));
    c = b;
    putPixel(step, row, i, V.pack16(a, a));
  }
  return i;
}

function paeth<K extends Exact<int>>(step: K, from: Uint8Array, row: Uint8Array, above: Uint8Array): void {
  const d = V.simd128();
  // Where the row above repeats a pixel, this is Sub.
  const isFlat = (at: usize): boolean => {
    "use inline";
    return step !== 6 && at >= 16 && at + 16 <= row.length && V.isZero(V.xor(V.load(d, above, at), V.load(d, above, at - step)));
  };
  let i = 0;
  while (i + reachOf(step) <= row.length) {
    let end = i + 64;
    while (end < row.length && !isFlat(end)) end += 64;
    i = paethOf(step, from, row, above, i, Math.min(end, row.length));
    if (!isFlat(i)) continue;
    for (let last = lastRepeated(step, V.load(d, row, i - 16)); isFlat(i); i += 16) last = subOfBlock(step, from, row, i, last);
  }
  byBytes(from, row, above, step, i, nearest);
}

function withLeft<K extends Exact<int>>(step: K, type: u8, from: Uint8Array, row: Uint8Array, above: Uint8Array): void {
  "use inline";
  if (type === 1) sub(step, from, row, above);
  else if (type === 3) average(step, from, row, above);
  else paeth(step, from, row, above);
}

/** `from` may be `row` for a step of 4. All three are as long. */
export function unfilter(type: u8, step: Int<1, 8>, from: Uint8Array, row: Uint8Array, above: Uint8Array): void {
  if (type === 0) return row.set(from);
  if (type === 2) return V.widest(d => up(d, from, row, above));
  if (type > 4) fail();
  if (step === 4) withLeft(4, type, from, row, above);
  else if (step === 1) withLeft(1, type, from, row, above);
  else if (step === 2) withLeft(2, type, from, row, above);
  else if (step === 6) withLeft(6, type, from, row, above);
  else withLeft(8, type, from, row, above);
}

function filterWith<W extends Width>(d: Cpu<W>, row: Uint8Array, above: Uint8Array, lines: Uint8Array, stride: usize): u8 {
  const zero = V.splat8(d, 0);
  let none = V.as64(zero), sub = none, up = none, average = none, paeth = none;
  const filter = (x: U8<W>, a: U8<W>, b: U8<W>, c: U8<W>, at: usize): void => {
    const keep = (v: U8<W>, type: u8): U64<W> => (V.store(lines, type * stride + 1 + at, v), V.sum8(V.min8(v, V.sub(zero, v))));
    const pa = apart(b, c), pb = apart(a, c), isBetween = V.xor(V.eq(V.max8(a, c), a), V.eq(V.max8(b, c), b));
    const least = V.min8(V.min8(pa, pb), V.choose(isBetween, apart(pa, pb), V.addSaturated(pa, pb)));
    none = V.add(none, keep(x, 0));
    sub = V.add(sub, keep(V.sub(x, a), 1));
    up = V.add(up, keep(V.sub(x, b), 2));
    average = V.add(average, keep(V.sub(x, averageDown(d, a, b)), 3));
    paeth = V.add(paeth, keep(V.sub(x, V.choose(V.eq(pa, least), a, V.choose(V.eq(pb, least), b, c))), 4));
  };
  filter(V.loadPart(d, row, 0, 4), zero, V.loadPart(d, above, 0, 4), zero, 0);
  let i = 4;
  for (; i + d.bytes <= row.length; i += d.bytes)
    filter(V.load(d, row, i), V.load(d, row, i - 4), V.load(d, above, i), V.load(d, above, i - 4), i);
  const rest = row.length - i, part = (bytes: Uint8Array, at: usize): U8<W> => V.loadPart(d, bytes, at, rest);
  if (rest > 0) filter(part(row, i), part(row, i - 4), part(above, i), part(above, i - 4), i);
  let best: u8 = 0, least = 2 ** 53 - 1;
  const consider = (sums: U64<W>, type: u8): void => {
    let sum = 0;
    for (let k = 0; k < d.bytes >> 3; k++) sum += int(V.lane(sums, k));
    if (sum < least) [best, least] = [type, sum];
  };
  consider(none, 0);
  consider(sub, 1);
  consider(up, 2);
  consider(average, 3);
  consider(paeth, 4);
  return best;
}

/** Filters a row of RGBA in all ways, each behind room for its type and with 64 bytes to spare. The one that comes nearest to zero */
export function filterRgba(row: Uint8Array, above: Uint8Array, lines: Uint8Array, stride: usize): u8 {
  return V.widest(d => filterWith(d, row, above, lines, stride));
}
