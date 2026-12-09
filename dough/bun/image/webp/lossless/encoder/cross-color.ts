"use dough";
// Takes from red what green tells about it, and from blue what green and red do. From webp/lossless/encoder/cross_color.rs
import * as V from "dough";
import { ctz64, either, requires, u64 } from "dough";
import type { Cpu } from "dough";
import { clear, ONE_BIT, Totals } from "./entropy.ts";
import { subtracted, Tiles } from "./tiles.ts";
import type { TileBits } from "./tiles.ts";

export const MOST_TILE_BITS = 5;
const DIRECTIONS = new Int8Array([0, -1, 0, 1, -1, 0, 1, 0, -1, -1, -1, 1, 1, -1, 1, 1]);

function signed(byte: int): i8 {
  "use inline";
  return (byte << 24) >> 24;
}

class Multipliers implements Value {
  constructor(
    readonly greenToRed: i8,
    readonly greenToBlue: i8,
    readonly redToBlue: i8,
  ) {}

  static from(pixel: u32): Multipliers {
    return new Multipliers(signed(pixel), signed(pixel >>> 8), signed(pixel >>> 16));
  }

  toPixel(): u32 {
    return ((this.greenToRed & 255) | ((this.greenToBlue & 255) << 8) | ((this.redToBlue & 255) << 16) | 0xff000000) >>> 0;
  }

  apply(pixel: u32): u32 {
    "use inline";
    const green = signed(pixel >>> 8), fromBlue = ((this.greenToBlue * green) >> 5) + ((this.redToBlue * signed(pixel >>> 16)) >> 5);
    return subtracted(pixel, ((((this.greenToRed * green) >> 5) & 255) << 16) | (fromBlue & 255));
  }
}

/** In lanes of 16 bits a pixel is blue and green, then red and alpha. `(a * b) >> 5` is the upper half of `(a << 8) * (b << 3)`. */
function applyTo<W extends Width>(d: Cpu<W>, row: Uint32Array, by: Multipliers): void {
  "use inline";
  const k = 128, greens = V.repeat(d, V.u8x16(k, 1, k, 1, k, 5, k, 5, k, 9, k, 9, k, 13, k, 13));
  const reds = V.repeat(d, V.u8x16(k, 2, k, k, k, 6, k, k, k, 10, k, k, k, 14, k, k));
  const green = V.as16(V.splat32(d, (((by.greenToBlue * 8) & 0xffff) | (by.greenToRed << 19)) >>> 0));
  const red = V.splat16(d, (by.redToBlue * 8) & 0xffff);
  let x = 0;
  for (; x + (d.bytes >> 2) <= row.length; x += d.bytes >> 2) {
    const pixels = V.as8(V.load(d, row, x));
    const times = (order: U8<W>, factor: U16<W>): U16<W> => V.mulHighSigned16(V.as16(V.shuffle(pixels, order)), factor);
    V.store(row, x, V.as32(V.sub(pixels, V.as8(V.and(V.add(times(greens, green), times(reds, red)), V.splat16(d, 255))))));
  }
  for (; x < row.length; x++) row[x] = by.apply(row[x]);
}

/** The colors of a tile. Most of those that several pixels have are there only once. */
class Colors {
  private readonly pixels: Inline<Uint32Array, 1024> = new Uint32Array(1024);
  private readonly counts: Inline<Uint16Array, 1024> = new Uint16Array(1024);
  private used: Int<0, 1024> = 0;
  /** By hash, where in `pixels` a color may be */
  private readonly indices: Inline<Uint16Array, 2048> = new Uint16Array(2048);
  private readonly greens: Inline<Uint16Array, 1056> = new Uint16Array(1056);
  private readonly reds: Inline<Uint16Array, 1056> = new Uint16Array(1056);
  private readonly blues: Inline<Uint16Array, 1056> = new Uint16Array(1056);
  private readonly values: Inline<Uint16Array, 1056> = new Uint16Array(1056);
  private readonly byValue: Inline<Uint16Array, 256> = new Uint16Array(256);

  clear(): void {
    this.counts.fill(0, 0, this.used);
    this.used = 0;
  }

  private add(pixel: u32, count: u8): void {
    "use inline";
    const color = pixel & 0xffffff, key = Math.imul(color, 0x1e35a7bd) >>> 21, known = this.indices[key] & 1023;
    const used = this.used, at = either(this.pixels[known] === color, Math.min(known, used), used) & 1023;
    this.indices[key] = at;
    this.pixels[at] = color;
    this.counts[at] += count;
    this.used = Math.max(used, at + 1);
  }

  addRow(row: Uint32Array): void {
    const d = V.simd128();
    let x = 0;
    for (; x + 4 <= row.length; x += 4) {
      if (V.isZero(V.xor(V.load(d, row, x), V.splat32(d, row[x])))) this.add(row[x], 4);
      else for (const i of [0, 1, 2, 3] as const) this.add(row[x + i], 1);
    }
    for (; x < row.length; x++) this.add(row[x], 1);
  }

  finish(): void {
    for (let i = 0; i < this.used; i++) {
      this.greens[i] = signed(this.pixels[i] >>> 8);
      this.reds[i] = signed(this.pixels[i] >>> 16);
      this.blues[i] = this.pixels[i] & 255;
    }
  }

  /** Of what is left of red, or else of blue. Only the low byte of a value is right. */
  cost<W extends Width>(d: Cpu<W>, totals: Totals, isRed: boolean, fromGreen: i8, fromRed: i8): int {
    "use noinline";
    const { byValue, counts, greens, reds, used, values } = this, from = isRed ? reds : this.blues;
    const green = V.splat16(d, fromGreen & 0xffff), red = V.splat16(d, fromRed & 0xffff);
    for (let at = 0; at < used; at += d.bytes >> 1) {
      const deltas = V.add(V.shr(V.mul(V.load(d, greens, at), green), 5), V.shr(V.mul(V.load(d, reds, at), red), 5));
      V.store(values, at, V.sub(V.load(d, from, at), deltas));
    }
    clear(d, byValue);
    for (let i = 0; i < used; i++) byValue[values[i] & 255] += counts[i];
    return totals.costOf(d, byValue);
  }
}

/** For being 0, or the same as in a tile nearby */
function bonus(multiplier: i8, before: i8, above: i8): int {
  return ((multiplier === before ? 1 : 0) + (multiplier === above ? 1 : 0) + (multiplier === 0 ? 1 : 0)) * 3 * ONE_BIT;
}

function bestForRed<W extends Width>(d: Cpu<W>, tile: Colors, totals: Totals, before: i8, above: i8): i8 {
  const cost = (fromGreen: i8): int => tile.cost(d, totals, true, fromGreen, 0) - bonus(fromGreen, before, above);
  let best: i8 = 0, least = cost(0);
  for (let step = 32; step >= 2; step >>= 1) {
    for (const candidate of [signed(best - step), signed(best + step)]) {
      const its = cost(candidate);
      if (its >= least) continue;
      [best, least] = [candidate, its];
      break;
    }
  }
  return best;
}

function best<W extends Width>(d: Cpu<W>, tile: Colors, reds: Totals, blues: Totals, before: Multipliers, above: Multipliers): Multipliers {
  const cost = (green: i8, red: i8): int =>
    tile.cost(d, blues, false, green, red) -
    bonus(green, before.greenToBlue, above.greenToBlue) -
    bonus(red, before.redToBlue, above.redToBlue);
  // What has been tried is no better the next time. The rest is where it starts.
  const tried: Inline<Uint16Array, 64> = new Uint16Array(64);
  let fromGreen: i8 = 0, fromRed: i8 = 0, least = cost(0, 0), tries = 0;
  for (const step of [16, 16, 8, 4, 2, 2, 2]) {
    for (let i = 0; i < 16; i += 2) {
      const green = signed(fromGreen + DIRECTIONS[i] * step);
      const red = signed(fromRed + DIRECTIONS[i + 1] * step), both = (green & 255) * 256 + (red & 255);
      if (tried.includes(both)) continue;
      tried[tries++] = both;
      const its = cost(green, red);
      if (its < least) [fromGreen, fromRed, least] = [green, red, its];
    }
  }
  return new Multipliers(bestForRed(d, tile, reds, before.greenToRed, above.greenToRed), fromGreen, fromRed);
}

/** Whether it is likely to be copied from the left or from above */
function repeats(pixels: Uint32Array, at: int, width: u16): boolean {
  "use inline";
  const pixel = pixels[at];
  if (at >= 2 && pixel === pixels[at - 1] && pixel === pixels[at - 2]) return true;
  const up = at - width;
  return up >= 2 && pixel === pixels[up] && pixels[at - 1] === pixels[up - 1] && pixels[at - 2] === pixels[up - 2];
}

function countNew<W extends Width>(
  d: Cpu<W>,
  pixels: Uint32Array,
  from: usize,
  to: usize,
  width: u16,
  reds: Uint16Array,
  blues: Uint16Array,
): void {
  "use inline";
  requires(reds.length >= 256 && blues.length >= 256);
  const lanes = d.bytes >> 2, count = (pixel: u32): void => void (reds[(pixel >>> 16) & 255]++, blues[pixel & 255]++);
  let at = from;
  for (; at >= width + 2 && at + lanes <= to; at += lanes) {
    const get = (back: int): U32<W> => V.load(d, pixels, at - back), a = get(0), b = get(1), c = get(2);
    const fromAbove = V.and(V.and(V.eq(a, get(width)), V.eq(b, get(width + 1))), V.eq(c, get(width + 2)));
    const copied = V.topBits32(V.or(V.and(V.eq(a, b), V.eq(a, c)), fromAbove));
    for (let left = copied ^ u64((1 << lanes) - 1); left !== 0n; left &= left - 1n) count(pixels[at + ctz64(left)]);
  }
  for (; at < to; at++) if (!repeats(pixels, at, width)) count(pixels[at]);
}

/** The multipliers of each tile. `narrow` is for their rows. */
export function crossColors<W extends Width, N extends Width>(
  d: Cpu<W>,
  narrow: Cpu<N>,
  pixels: Uint32Array,
  width: u16,
  height: u16,
  bits: TileBits,
): Tiles {
  const tiles = new Tiles(width, height, bits), redTotals = new Totals(3, 240), blueTotals = new Totals(3, 240), tile = new Colors();
  const reds = new Uint16Array(256), blues = new Uint16Array(256), side = 1 << bits;
  let before = new Multipliers(0, 0, 0);
  for (let top = 0, index = 0; top < height; top += side) {
    for (let x = 0; x < width; x += side) {
      const bottom = Math.min(top + side, height), across = Math.min(side, width - x);
      tile.clear();
      for (let y = top; y < bottom; y++) tile.addRow(pixels.subarray(y * width + x, y * width + x + across));
      tile.finish();
      before = best(d, tile, redTotals, blueTotals, before, Multipliers.from(top > 0 ? tiles.pixels[index - tiles.perRow] : 0));
      tiles.pixels[index++] = before.toPixel();
      clear(d, reds);
      clear(d, blues);
      for (let y = top; y < bottom; y++) applyTo(narrow, pixels.subarray(y * width + x, y * width + x + across), before);
      for (let y = top; y < bottom; y++) countNew(narrow, pixels, y * width + x, y * width + x + across, width, reds, blues);
      redTotals.add(d, reds);
      blueTotals.add(d, blues);
    }
  }
  tiles.merge();
  return tiles;
}
