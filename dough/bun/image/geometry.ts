"use dough";
"use on demand";
// From jsc/bindings/image_resize.cpp
import * as V from "dough";
import { check, load32, store16, store32 } from "dough";
import type { Cpu } from "dough";
import { ceilDiv, newBytes, Picture, roomFor, roomToFill, single as f } from "./picture.ts";

export const enum Filter {
  Box,
  Bilinear,
  Lanczos3,
  Mitchell,
  Nearest,
  Cubic,
  Lanczos2,
  Mks2013,
  Mks2021,
}
const RADII = new Float64Array([0.5, 1, 3, 2, 0.5, 2, 2, 2.5, 4.5]);
const SHIFT = 14;
const ROUNDING = 1 << (SHIFT - 1);
const BACKWARDS = new Uint32Array([15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);

function sinc(x: number): number {
  return x < 1e-8 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
}

function cubic(b: number, c: number, x: number): number {
  const xx = x * x;
  if (x < 1) return ((12 - 9 * b - 6 * c) * xx * x + (-18 + 12 * b + 6 * c) * xx + (6 - 2 * b)) / 6;
  return x < 2 ? ((-b - 6 * c) * xx * x + (6 * b + 30 * c) * xx + (-12 * b - 48 * c) * x + (8 * b + 24 * c)) / 6 : 0;
}

function kernel(filter: Filter, signed: number): number {
  const x = Math.abs(signed);
  if (filter === Filter.Box || filter === Filter.Nearest) return signed > -0.5 && signed <= 0.5 ? 1 : 0;
  if (x >= RADII[filter]) return 0;
  if (filter === Filter.Bilinear) return 1 - x;
  if (filter === Filter.Mitchell) return cubic(1 / 3, 1 / 3, x);
  if (filter === Filter.Cubic) return cubic(0, 0.5, x);
  if (filter === Filter.Mks2013)
    return x >= 1.5 ? (-(x - 2.5) * (x - 2.5)) / 8 : x >= 0.5 ? (4 * x * x - 11 * x + 7) / 4 : 17 / 16 - (7 * x * x) / 4;
  if (filter !== Filter.Mks2021) return sinc(x) * sinc(x / RADII[filter]);
  if (x >= 3.5) return -(4 * x * x - 36 * x + 81) / 1152;
  if (x >= 2.5) return (4 * x * x - 27 * x + 45) / 144;
  if (x >= 1.5) return -(24 * x * x - 113 * x + 130) / 144;
  return x >= 0.5 ? (140 * x * x - 379 * x + 239) / 144 : 577 / 576 - (239 * x * x) / 144;
}

function toEven(x: number): number {
  "use inline";
  return x + 6755399441055744 - 6755399441055744;
}

function greatestDivisor(a: u32, b: u32): u32 {
  return b === 0 ? a : greatestDivisor(b, a % b);
}

/** Whether a small error would have changed nothing */
function weigh(filter: Filter, start: u32, center: number, stretch: number, count: u32, exact: Float64Array, weights: Int16Array): boolean {
  let sum = 0.0, rounded = 0, largest = 0, isClear = true;
  for (let k = 0; k < count; k++) sum += exact[k] = kernel(filter, (start + k - center) * stretch);
  const share = sum !== 0 ? 1 / sum : 0;
  for (let k = 0; k < count; k++) {
    const scaled = exact[k] * share * (1 << SHIFT), near = toEven(scaled), weight = Math.max(-32768, Math.min(near, 32767)) | 0;
    weights[k] = weight;
    rounded += weight;
    if (Math.abs(weight) > Math.abs(weights[largest])) largest = k;
    isClear &&= Math.abs(scaled - near) < 0.4999;
  }
  weights[largest] += (1 << SHIFT) - rounded;
  return isClear;
}

/** What each pixel along one axis is made of: pairs of neighbours, with weights that add up to `1 << SHIFT`. Zeros follow them. */
class Taps {
  /** The first pair and their number, for whole sixteens of pixels */
  readonly starts: Lasting<Uint32Array>;
  readonly counts: Lasting<Uint8Array>;
  /** For each sixteen: their first pairs of weights, their second ones, and so on */
  readonly weights: Lasting<Uint8Array>;
  private readonly stride: Int<64, 8256>;
  most: u8 = 0;

  constructor(filter: Filter, from: u32, to: u32) {
    const scale = to / from, stretch = filter === Filter.Nearest || scale >= 1 ? 1 : scale;
    const support = Math.min(RADII[filter] / stretch, 127), room = 16 * ceilDiv(to, 16);
    const most = Math.min(256, Math.ceil(RADII[filter] / Math.min(scale, 1)) * 2 + 2) | 0;
    // But for errors of rounding, the weights repeat. Those make no difference if nothing jumps or is half way between two numbers.
    const times = filter === Filter.Box || filter === Filter.Nearest ? 1 : greatestDivisor(from, to), period = Math.trunc(to / times);
    const exact = new Float64Array(256), found = new Int16Array(roomFor((times > 1 ? period : 1) * most, 2));
    /** For what `found` has been made: the count, and above it the first pixel, less the periods before */
    const madeFor = new Float64Array(times > 1 ? period : 1);
    this.stride = 64 * ((most >> 1) + 1);
    this.starts = new Uint32Array(room);
    this.counts = new Uint8Array(room);
    this.weights = newBytes((room >>> 4) * this.stride + 64);
    for (let i = 0, nth = 0, before = 0; i < to; i++) {
      const center = (i + 0.5) / scale - 0.5, start = Math.max(Math.floor(center - support + 0.5), 0) >>> 0;
      const count = Math.min(Math.min(Math.floor(center + support + 0.5) >>> 0, from - 1) - start + 1, most);
      const weights = found.subarray(nth * most, (nth + 1) * most), wanted = (start - before + from) * 512 + count;
      if (times === 1 || madeFor[nth] !== wanted) madeFor[nth] = weigh(filter, start, center, stretch, count, exact, weights) ? wanted : 0;
      if (times > 1 && ++nth === period) (nth = 0), (before += Math.trunc(from / times));
      let first = 0, end = count;
      while (end > 1 && weights[end - 1] === 0) end--;
      while (first + 1 < end && weights[first] === 0) first++;
      const lead = (start + first) & 1, kept = this.of(i, this.stride);
      for (let k = first, nth = lead; k < end; k++, nth++) store16(kept, 64 * (nth >> 1) + 2 * (nth & 1), weights[k] & 0xffff);
      this.starts[i] = (start + first) >>> 1;
      this.counts[i] = (lead + end - first + 1) >> 1;
      this.most = Math.max(this.most, this.counts[i]);
    }
  }

  of(pixel: u32, length: u16): View<Uint8Array> {
    "use inline";
    const start = (pixel >>> 4) * this.stride + 4 * (pixel & 15);
    return this.weights.subarray(start, start + length);
  }
}

/** For each pair of pixels 64 bytes: of four rows from `y` on, 16 bits for each channel of either by turns */
function spread<W extends Width>(d: Cpu<W>, from: Uint8Array, length: u32, y: u32, height: u32, to: Uint8Array): void {
  const first = V.inEachBlock(d, 0, 128, 4, 128, 1, 128, 5, 128, 2, 128, 6, 128, 3, 128, 7, 128), second = V.or(first, V.splat8(d, 8));
  const row = (i: u8): usize => Math.min(y + i, height - 1) * length, r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const put = (fours: U8<W>, at: int): void => {
    V.store(to, at, V.shuffle(fours, first));
    V.store(to, at + 64, V.shuffle(fours, second));
  };
  for (let x = 0; x < length; x += d.bytes) {
    const load = (at: usize): U8<W> => (at + d.bytes <= from.length ? V.load(d, from, at) : V.loadPart(d, from, at, from.length - at));
    const a = load(r0 + x), b = load(r1 + x), c = load(r2 + x), e = load(r3 + x), at = 8 * x;
    if (d.bytes === 16) put(a, at), put(b, at + 16), put(c, at + 32), put(e, at + 48);
    const ab0 = V.evenBlocks(a, b), ab1 = V.oddBlocks(a, b), ce0 = V.evenBlocks(c, e), ce1 = V.oddBlocks(c, e);
    if (d.bytes === 32) put(ab0, at), put(ce0, at + 32), put(ab1, at + 128), put(ce1, at + 160);
    if (d.bytes < 64) continue;
    put(V.evenBlocks(ab0, ce0), at), put(V.evenBlocks(ab1, ce1), at + 128);
    put(V.oddBlocks(ab0, ce0), at + 256), put(V.oddBlocks(ab1, ce1), at + 384);
  }
}

function narrowed<W extends Width>(a: U32<W>, b: U32<W>, c: U32<W>, e: U32<W>): U8<W> {
  "use inline";
  return V.pack16(V.pack32(V.shrSigned(a, SHIFT), V.shrSigned(b, SHIFT)), V.pack32(V.shrSigned(c, SHIFT), V.shrSigned(e, SHIFT)));
}

/** Four pixels of four rows at a time, a row for each block of a vector */
function across<W extends Width>(d: Cpu<W>, p: Picture, taps: Taps, pairs: Uint8Array, to: Uint8Array): void {
  const starts = taps.starts, length = 4 * starts.length, span = 64 * taps.most;
  for (let y = 0; y < p.height; y += 4) {
    spread(d, p.rgba, 4 * p.width, y, p.height, pairs);
    for (let x = 0; x + 4 <= starts.length; x += 4) {
      const under = (i: u8): View<Uint8Array> => pairs.subarray(64 * starts[x + i], 64 * starts[x + i] + span);
      const weights = taps.of(x, span), p0 = under(0), p1 = under(1), p2 = under(2), p3 = under(3);
      check(weights.length >= span && p0.length >= span && p1.length >= span && p2.length >= span && p3.length >= span);
      for (const part of [0, 16, 32, 48] as const) {
        if (part % d.bytes !== 0) continue;
        let a = V.splat32(d, ROUNDING), b = a, c = a, e = a;
        for (let at = 0; at + 64 <= span; at += 64) {
          const weigh = (some: Uint8Array, nth: u8): U32<W> =>
            V.mulAdd16(V.as16(V.load(d, some, at + part)), V.as16(V.loadSplat32(d, weights, at + 4 * nth)));
          a = V.add(a, weigh(p0, 0));
          b = V.add(b, weigh(p1, 1));
          c = V.add(c, weigh(p2, 2));
          e = V.add(e, weigh(p3, 3));
        }
        const rows = narrowed(a, b, c, e), at = (y + (part >> 4)) * length + 4 * x;
        V.store(to, at, V.block(rows, 0));
        if (d.bytes > 16) V.store(to, at + length, V.block(rows, 1));
        if (d.bytes > 32) V.store(to, at + 2 * length, V.block(rows, 2)), V.store(to, at + 3 * length, V.block(rows, 3));
      }
    }
  }
}

/** `to` has room for a vector behind its rows. */
function down<W extends Width>(d: Cpu<W>, from: Uint8Array, taps: Taps, apart: u32, to: Uint8Array, length: u32, height: u32): void {
  const { starts, counts } = taps, zero = V.splat8(d, 0);
  for (let y = 0; y < height; y++) {
    const rows = from.subarray(2 * starts[y] * apart), out = to.subarray(y * length), weights = taps.of(y, 64 * counts[y]);
    for (let x = 0; x < length; x += d.bytes) {
      let a = V.splat32(d, ROUNDING), b = a, c = a, e = a;
      for (let k = 0, at = x; k + 64 <= weights.length; k += 64, at += 2 * apart) {
        const upper = V.load(d, rows, at), lower = V.load(d, rows, at + apart), both = V.as16(V.loadSplat32(d, weights, k));
        const low = V.zipLow(upper, lower), high = V.zipHigh(upper, lower);
        a = V.add(a, V.mulAdd16(V.as16(V.zipLow(low, zero)), both));
        b = V.add(b, V.mulAdd16(V.as16(V.zipHigh(low, zero)), both));
        c = V.add(c, V.mulAdd16(V.as16(V.zipLow(high, zero)), both));
        e = V.add(e, V.mulAdd16(V.as16(V.zipHigh(high, zero)), both));
      }
      V.store(out, x, narrowed(a, b, c, e));
    }
  }
}

export function resized(p: Picture, width: u32, height: u32, filter: Filter): Picture {
  const columns = new Taps(filter, p.width, width), rows = new Taps(filter, p.height, height), apart = 4 * columns.starts.length;
  const between = roomToFill(4 * apart * ceilDiv(p.height, 4) + 64), pairs = roomToFill(32 * p.width + 64 * (columns.most + 9));
  const out: Lasting<Uint8Array> = roomToFill(4 * width * height + 64);
  V.widest(d => {
    const aligned = between.subarray(V.toAligned(d, between));
    across(d, p, columns, pairs.subarray(V.toAligned(d, pairs)), aligned);
    down(d, aligned, rows, apart, out, 4 * width, height);
  });
  return new Picture(out.subarray(0, 4 * width * height), width, height, p.profile);
}

/** The pixels from `start` to `end` change places with those that mirror them. */
function reverse<W extends Width>(d: Cpu<W>, rgba: Uint8Array, start: usize, end: usize): void {
  const wide = V.withAvx2(d), order = V.load(d, BACKWARDS, 16 - (d.bytes >> 2));
  const turned = (at: int): U8<W> => {
    const pixels = V.as32(V.load(d, rgba, at));
    return V.as8(wide !== null ? V.permute32(wide, pixels, order) : V.pick32(pixels, 3, 2, 1, 0));
  };
  let low = start, high = end;
  for (; high - low >= d.bytes; low += d.bytes, high -= d.bytes) {
    const a = turned(low), b = turned(high - d.bytes);
    V.store(rgba, low, b);
    V.store(rgba, high - d.bytes, a);
  }
  for (; high - low >= 8; low += 4, high -= 4) {
    const a = load32(rgba, low);
    store32(rgba, low, load32(rgba, high - 4));
    store32(rgba, high - 4, a);
  }
}

const TILE = 32;

/** Column `x` becomes the row at `start + x * below`. Row `y` comes from `first + y * next`. */
function transposed(p: Picture, first: int, next: int, start: int, below: int): Picture {
  const { rgba: from, width, height } = p, to = roomToFill(from.length), d = V.simd128();
  if (width < 4 || height < 4) {
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) store32(to, start + x * below + 4 * y, load32(from, first + y * next + 4 * x));
    return new Picture(to, height, width, p.profile);
  }
  for (let top = 0; top < height; top += TILE) {
    const bottom = Math.min(top + TILE, height);
    for (let left = 0; left < width; left += 4) {
      const x = Math.min(left, width - 4), out = start + x * below;
      for (let upper = top; upper < bottom; upper += 4) {
        const y = Math.min(upper, height - 4), at = first + y * next + 4 * x;
        const row = (i: u8): u32x4 => V.as32(V.load(d, from, at + i * next));
        const a = row(0), b = row(1), c = row(2), e = row(3);
        const ab0 = V.as64(V.zipLow(a, b)), ab1 = V.as64(V.zipHigh(a, b)), ce0 = V.as64(V.zipLow(c, e)), ce1 = V.as64(V.zipHigh(c, e));
        V.store(to, out + 4 * y, V.as8(V.zipLow(ab0, ce0)));
        V.store(to, out + 4 * y + below, V.as8(V.zipHigh(ab0, ce0)));
        V.store(to, out + 4 * y + 2 * below, V.as8(V.zipLow(ab1, ce1)));
        V.store(to, out + 4 * y + 3 * below, V.as8(V.zipHigh(ab1, ce1)));
      }
    }
  }
  return new Picture(to, height, width, p.profile);
}

/** Clockwise. This and those below may use `p` up. */
export function rotated(p: Picture, degrees: u16): Picture {
  const { width: w, height: h } = p;
  if (degrees === 90) return transposed(p, 4 * w * (h - 1), -4 * w, 0, 4 * h);
  if (degrees === 270) return transposed(p, 0, 4 * w, 4 * h * (w - 1), -4 * h);
  if (degrees === 180) V.widest(d => reverse(d, p.rgba, 0, 4 * w * h));
  return p;
}

export function mirrored(p: Picture): Picture {
  const length = 4 * p.width;
  V.widest(d => {
    for (let y = 0; y < p.height; y++) reverse(d, p.rgba, y * length, (y + 1) * length);
  });
  return p;
}

export function upsideDown(p: Picture): Picture {
  const { rgba, height } = p, length = 4 * p.width, kept = roomToFill(length);
  for (let upper = 0, lower = (height - 1) * length; upper < lower; upper += length, lower -= length) {
    kept.set(rgba.subarray(upper, upper + length));
    rgba.copyWithin(upper, lower, lower + length);
    rgba.set(kept, lower);
  }
  return p;
}

/** How far it has come */
function modulateWidely<W extends Width>(d: Cpu<W, "avx2">, rgba: Uint8Array, factors: Lasting<f32[]>): usize {
  const factor = (i: u8): U32<W> => V.pick32(V.repeat(d, V.loadF32s(V.at128(d), factors, i)), 0, 0, 0, 0);
  const red = factor(0), green = factor(1), blue = factor(2), saturation = factor(3), brightness = factor(4);
  const byte = V.splat32(d, 255), sign = V.splat32(d, 0x80000000), half = V.splat32(d, 0x3f000000), most = V.floatBits(byte);
  let at = 0;
  for (; at + d.bytes <= rgba.length; at += d.bytes) {
    const pixels = V.as32(V.load(d, rgba, at)), channel = (shift: u8): U32<W> => V.floatBits(V.and(V.shr(pixels, shift), byte));
    const r = channel(0), g = channel(8), b = channel(16);
    const luma = V.fusedFloats(d, r, red, V.fusedFloats(d, g, green, V.mulFloats(b, blue)));
    const changed = (c: U32<W>, shift: u8): U32<W> => {
      const saturated = V.fusedFloats(d, V.addFloats(c, V.xor(luma, sign)), saturation, luma);
      const rounded = V.addFloats(V.mulFloats(saturated, brightness), half);
      return V.shl(V.intsOfFloats(V.minSigned32(V.maxSigned32(rounded, V.splat32(d, 0)), most)), shift);
    };
    V.store(rgba, at, V.as8(V.or(V.or(changed(r, 0), changed(g, 8)), V.or(changed(b, 16), V.and(pixels, V.splat32(d, 0xff000000))))));
  }
  return at;
}

export function modulate(rgba: Uint8Array, brightness: number, saturation: number): void {
  const factors: Lasting<f32[]> = [0.299, 0.587, 0.114, saturation, brightness, 0, 0, 0].map<f32>(x => Math.fround(x));
  const done = V.widest(d => {
    const wide = V.withAvx2(d);
    return wide === null ? 0 : modulateWidely(wide, rgba, factors);
  });
  for (let i = done; i + 4 <= rgba.length; i += 4) {
    const luma = f(rgba[i] * f(0.299) + f(rgba[i + 1] * f(0.587) + f(rgba[i + 2] * f(0.114))));
    for (let c = i; c < i + 3; c++)
      rgba[c] = Math.min(Math.max(f(f(f(f(rgba[c] - luma) * saturation + luma) * brightness) + 0.5), 0), 255) | 0;
  }
}
