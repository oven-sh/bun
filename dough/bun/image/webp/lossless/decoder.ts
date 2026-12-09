"use dough";
// From webp/lossless/decoder/{mod,transform}.rs and jsc/bindings/highway_webp_decoder.cpp
import * as V from "dough";
import { load32, requires, store32 } from "dough";
import type { Cpu } from "dough";
import { gradients, pixelAt } from "../../lanes.ts";
import { ceilDiv, fail, newBytes } from "../../picture.ts";
import { BitReader } from "./codes.ts";
import { readImage, readSubimage } from "./pixels.ts";
import { bundleBits, subsampled, Transform } from "./shared.ts";

const BLACK = 0xff000000;
/** How many pixels at least go through one transform after the other */
const BAND = 1024;

/** The first of four pixels, the sum of the first two and so on */
function runningSums(x: u8x16): u8x16 {
  "use inline";
  const zero = V.splat8(V.simd128(), 0), pairs = V.add(x, V.slide(zero, x, 12));
  return V.add(pairs, V.slide(zero, pairs, 8));
}

function addUp(p: Uint8Array, from: usize, to: usize, before: u32): void {
  "use inline";
  const d = V.simd128();
  let lefts = V.as8(V.splat32(d, before)), at = from;
  for (; at + 16 <= to; at += 16) {
    const sums = runningSums(V.load(d, p, at));
    V.store(p, at, V.add(sums, lefts));
    lefts = V.add(lefts, V.as8(V.pick32(V.as32(sums), 3, 3, 3, 3)));
  }
  for (; at + 4 <= to; at += 4) store32(p, at, V.lane(V.as32((lefts = V.add(lefts, pixelAt(p, at)))), 0));
}

function select(l: u8x16, tl: u8x16, t: u8x16, residual: u8x16): u8x16 {
  "use inline";
  const corners = V.as8(V.pick32(V.as32(tl), 0, 0, 0, 0));
  const distance = (a: u8x16): u32x4 => V.as32(V.distance8(V.as8(V.zipLow(V.as32(a), V.as32(corners))), corners));
  return V.choose(V.as8(V.gtSigned(distance(l), distance(t))), V.add(l, residual), V.add(t, residual));
}

function halfway(l: u8x16, tl: u8x16, t: u8x16): u8x16 {
  "use inline";
  const middle = V.average8(l, t), half = (a: u8x16): u8x16 => V.and(V.as8(V.shr(V.as16(a), 1)), V.splat8(V.simd128(), 127));
  return V.subSaturated(V.addSaturated(middle, half(V.subSaturated(middle, tl))), half(V.subSaturated(tl, middle)));
}

/** `above` starts at the top left of the first pixel of `row`. At the top right of the last is the first of its own row. */
function undoPrediction<W extends Width>(wide: Cpu<W>, mode: u8, row: Uint8Array, left: u32, above: Uint8Array): void {
  "use inline";
  requires(above.length >= row.length + 8);
  const d = V.simd128(), put = (at: usize, v: u8x16): void => store32(row, at, V.lane(V.as32(v), 0));
  const not = <X extends Width>(e: Cpu<X>, v: U8<X>): U8<X> => V.xor(v, V.splat8(e, 255)), mean = V.average8;
  // Pixels that do not depend on each other: those so many bytes into `above`, or the average of them and the next
  const addToAll = (from: Int<0, 8>, isAverage: boolean): void => {
    const some = <X extends Width>(e: Cpu<X>, get: (bytes: Uint8Array, at: usize) => U8<X>, at: usize): U8<X> => {
      const first = get(above, at + from);
      return V.add(get(row, at), isAverage ? not(e, mean(not(e, first), not(e, get(above, at + from + 4)))) : first);
    };
    let at = 0;
    for (; at + wide.bytes <= row.length; at += wide.bytes) V.store(row, at, some(wide, (bytes, i) => V.load(wide, bytes, i), at));
    for (; at + 16 <= row.length; at += 16) V.store(row, at, some(d, (bytes, i) => V.load(d, bytes, i), at));
    for (; at + 4 <= row.length; at += 4) put(at, some(d, pixelAt, at));
  };
  // An average that rounds down is one that rounds up with all bits inverted. That makes the way to the next pixel the shortest.
  const addAverage = (predict: (l: u8x16, tl: u8x16, t: u8x16, tr: u8x16) => u8x16): void => {
    let l = not(d, V.as8(V.splat32(d, left))), tl = not(d, pixelAt(above, 0)), t = not(d, pixelAt(above, 4));
    for (let at = 0; at + 4 <= row.length; at += 4) {
      const tr = not(d, pixelAt(above, at + 8));
      l = V.sub(predict(l, tl, t, tr), pixelAt(row, at));
      put(at, not(d, l));
      [tl, t] = [t, tr];
    }
  };
  // For those that give the left pixel if the two above are alike
  const addGradient = (next: (l: u8x16, tl: u8x16, t: u8x16, residual: u8x16) => u8x16): void => {
    let l = V.as8(V.splat32(d, left)), at = 0;
    const one = (i: usize): void => put(i, (l = next(l, pixelAt(above, i), pixelAt(above, i + 4), pixelAt(row, i))));
    for (; at + 16 <= row.length; at += 16) {
      if (V.isZero(V.xor(V.load(d, above, at), V.load(d, above, at + 4)))) {
        const pixels = V.add(runningSums(V.load(d, row, at)), V.as8(V.pick32(V.as32(l), 0, 0, 0, 0)));
        V.store(row, at, pixels);
        l = V.as8(V.pick32(V.as32(pixels), 3, 3, 3, 3));
      } else for (const i of [0, 4, 8, 12] as const) one(at + i);
    }
    for (; at + 4 <= row.length; at += 4) one(at);
  };
  switch (mode) {
    case 1:
      return addUp(row, 0, row.length, left);
    case 2:
      return addToAll(4, false);
    case 3:
      return addToAll(8, false);
    case 4:
      return addToAll(0, false);
    case 5:
      return addAverage((l, tl, t, tr) => mean(mean(l, tr), t));
    case 6:
      return addAverage((l, tl, t, tr) => mean(l, tl));
    case 7:
      return addAverage((l, tl, t, tr) => mean(l, t));
    case 8:
      return addToAll(0, true);
    case 9:
      return addToAll(4, true);
    case 10:
      return addAverage((l, tl, t, tr) => mean(mean(l, tl), mean(t, tr)));
    case 11:
      return addGradient(select);
    case 12:
      return addGradient((l, tl, t, residual) => V.add(gradients(l, tl, t), residual));
    case 13:
      return addAverage((l, tl, t, tr) => halfway(l, tl, t));
  }
  let at = 0;
  for (; at + 16 <= row.length; at += 16) V.store(row, at, V.add(V.load(d, row, at), V.as8(V.splat32(d, BLACK))));
  for (; at + 4 <= row.length; at += 4) row[at + 3] += 255;
}

/** In lanes of 16 bits a pixel is red and green, then blue and alpha. `(a * b) >> 5` is the upper half of `(a << 8) * (b << 3)`. */
function uncrossed<W extends Width>(d: Cpu<W>, pixels: U8<W>, fromGreen: u32, fromRed: u32): U8<W> {
  "use inline";
  const delta = (colors: U16<W>, by: u32): U8<W> => V.as8(V.and(V.mulHighSigned16(colors, V.as16(V.splat32(d, by))), V.splat16(d, 255)));
  const greens = V.repeat(d, V.u8x16(128, 1, 128, 1, 128, 5, 128, 5, 128, 9, 128, 9, 128, 13, 128, 13));
  const some = V.add(pixels, delta(V.as16(V.shuffle(pixels, greens)), fromGreen));
  return V.add(some, delta(V.as16(V.shl(V.as32(some), 24)), fromRed));
}

function undoCrossColor<W extends Width>(d: Cpu<W>, row: Uint8Array, tiles: Uint8Array, bits: Int<2, 9>): void {
  const scaled = (byte: u8): u16 => ((byte << 24) >> 21) & 0xffff, narrow = V.simd128();
  for (let at = 0, tile = 0; at < row.length; tile += 4) {
    const end = Math.min(at + (4 << bits), row.length);
    const green = (scaled(tiles[tile + 2]) | (scaled(tiles[tile + 1]) << 16)) >>> 0, red = (scaled(tiles[tile]) << 16) >>> 0;
    for (; at + d.bytes <= end; at += d.bytes) V.store(row, at, uncrossed(d, V.load(d, row, at), green, red));
    for (; at + 16 <= end; at += 16) V.store(row, at, uncrossed(narrow, V.load(narrow, row, at), green, red));
    for (; at < end; at += 4) store32(row, at, V.lane(V.as32(uncrossed(narrow, pixelAt(row, at), green, red)), 0));
  }
}

function addGreen<W extends Width>(d: Cpu<W>, p: Uint8Array): void {
  const greens = V.repeat(d, V.u8x16(1, 128, 1, 128, 5, 128, 5, 128, 9, 128, 9, 128, 13, 128, 13, 128));
  let at = 0;
  for (; at + d.bytes <= p.length; at += d.bytes) V.store(p, at, V.add(V.load(d, p, at), V.shuffle(V.load(d, p, at), greens)));
  for (; at + 4 <= p.length; at += 4) {
    p[at] += p[at + 1];
    p[at + 2] += p[at + 1];
  }
}

class Step {
  /** Of the side of a tile, or of the indices in a bundle */
  readonly bits: Int<0, 9>;
  /** A pixel for each tile, or the palette */
  private readonly data: Lasting<Uint8Array>;

  constructor(
    readonly type: Transform,
    reader: BitReader,
    width: u16,
    height: u16,
  ) {
    if (type === Transform.ColorIndexing) {
      const count = (reader.read(8) & 255) + 1, stored = readSubimage(reader, count, 1), colors = new Uint8Array(1024);
      addUp(stored, 0, 4 * count, 0);
      colors.set(stored.subarray(0, 4 * count));
      this.bits = bundleBits(count);
      this.data = colors;
    } else {
      const bits = type === Transform.SubtractGreen ? 0 : 2 + (reader.read(3) & 7);
      this.bits = bits;
      this.data = bits === 0 ? new Uint8Array(0) : readSubimage(reader, subsampled(width, bits), subsampled(height, bits));
    }
  }

  private tilesAt(y: int, width: u16): Lasting<Uint8Array> {
    return this.data.subarray(4 * (y >> this.bits) * subsampled(width, this.bits));
  }

  private predictRow<W extends Width>(d: Cpu<W>, p: Uint8Array, width: u16, y: int): void {
    const { bits } = this, up = 4 * width, start = y * up, tiles = this.tilesAt(y, width);
    if (y === 0) return addUp(p, 0, up, BLACK);
    store32(p, start, V.lane(V.as32(V.add(pixelAt(p, start), pixelAt(p, start - up))), 0));
    for (let x = 1; x < width; ) {
      const end = Math.min(((x >> bits) + 1) << bits, width), at = start + 4 * x;
      undoPrediction(d, tiles[4 * (x >> bits) + 1] & 15, p.subarray(at, start + 4 * end), load32(p, at - 4), p.subarray(at - up - 4));
      x = end;
    }
  }

  /** Not for a palette that bundles */
  undo(p: Uint8Array, width: u16, from: int, to: int): void {
    const rows = p.subarray(4 * width * from, 4 * width * to), { data, type } = this;
    if (type === Transform.SubtractGreen) return V.widest(d => addGreen(d, rows));
    if (type === Transform.ColorIndexing)
      for (let at = 0; at + 4 <= rows.length; at += 4) store32(rows, at, load32(data, 4 * rows[at + 1]));
    const wide = V.simd256();
    for (let y = from; y < to && type === Transform.Predictor; y++)
      if (wide !== null) this.predictRow(wide, p, width, y);
      else this.predictRow(V.simd128(), p, width, y);
    for (let y = from; y < to && type === Transform.CrossColor; y++)
      V.widest(d => undoCrossColor(d, p.subarray(4 * width * y, 4 * width * (y + 1)), this.tilesAt(y, width), Math.max(this.bits, 2)));
  }

  unbundled(bundles: Uint8Array, width: u16, height: u16): Uint8Array {
    const { bits, data } = this, p = newBytes(4 * width * height + 32), perRow = subsampled(width, bits), each = 8 >> bits;
    for (let y = 0, at = 0; y < height; y++) {
      const row = bundles.subarray(4 * perRow * y);
      for (let x = 0, bundle = 0; x < width; x++, at += 4, bundle >>= each) {
        if ((x & ((1 << bits) - 1)) === 0) bundle = row[4 * (x >> bits) + 1];
        store32(p, at, load32(data, 4 * (bundle & ((1 << each) - 1))));
      }
    }
    return p;
  }
}

/** The last one first. A band stays as the predictor has left it until the one below has been predicted from it. */
function undo(steps: Step[], p: Uint8Array, width: u16, height: u16): void {
  const band = ceilDiv(BAND, Math.max(width, 1)), predictor = Math.max(steps.findIndex(s => s.type === Transform.Predictor), 0);
  for (let y = 0; y < height + band; y += band) {
    for (let i = steps.length - 1; i >= predictor && y < height; i--) steps[i].undo(p, width, y, Math.min(y + band, height));
    for (let i = predictor - 1; i >= 0 && y > 0; i--) steps[i].undo(p, width, y - band, Math.min(y, height));
  }
}

/** What follows the header is at `start`. There is some room behind the pixels. */
export function decodeLossless(bytes: Uint8Array, start: usize, width: u16, height: u16): Lasting<Uint8Array> {
  const reader = new BitReader(bytes, start), steps: Step[] = [];
  let coded = width;
  while (reader.read(1) === 1) {
    const type = (reader.read(2) & 3) as Transform;
    if (steps.some(s => s.type === type)) fail();
    const step = new Step(type, reader, coded, height);
    if (type === Transform.ColorIndexing) coded = subsampled(width, step.bits);
    steps.push(step);
  }
  const read = readImage(reader, coded, height), bundler = steps.findIndex(s => s.type === Transform.ColorIndexing && s.bits > 0);
  undo(steps.slice(bundler + 1), read, coded, height);
  if (bundler < 0) return read;
  const pixels = steps[bundler].unbundled(read, width, height);
  undo(steps.slice(0, bundler), pixels, width, height);
  return pixels;
}
