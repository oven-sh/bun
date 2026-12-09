"use dough";
// Leaves of each pixel what its neighbors do not tell. From webp/lossless/encoder/predictor.rs
import * as V from "dough";
import { ctz64, popcount64, u64 } from "dough";
import type { Cpu } from "dough";
import { apart, averageDown, gradients } from "../../../lanes.ts";
import { newBytes } from "../../../picture.ts";
import { clear, ONE_BIT, Totals } from "./entropy.ts";
import { fitted, subtracted, Tiles } from "./tiles.ts";
import type { TileBits } from "./tiles.ts";

export const BLACK = 0xff000000;
const MODES = 14;

function halfway(middle: u8x16, tl: u8x16): u8x16 {
  "use inline";
  const half = (a: u8x16): u8x16 => V.and(V.as8(V.shr(V.as16(a), 1)), V.splat8(V.simd128(), 127));
  return V.subSaturated(V.addSaturated(middle, half(V.subSaturated(middle, tl))), half(V.subSaturated(tl, middle)));
}

function select(l: u8x16, tl: u8x16, t: u8x16): u8x16 {
  "use inline";
  const d = V.simd128(), sum = (a: u8x16): u32x4 => V.mulAdd16(V.mulAdd8(apart(a, tl), V.splat8(d, 1)), V.splat16(d, 1));
  return V.choose(V.as8(V.gtSigned(sum(l), sum(t))), l, t);
}

/** Two rows of the image to work on. Behind each is the first pixel of the next one. */
class Rows {
  private above: Lasting<Uint32Array>;
  private current: Lasting<Uint32Array>;

  constructor(
    private readonly width: u16,
    /** Of pixels that are fully transparent, by what is predicted for them, so that nothing is left of them */
    readonly replacesColors: boolean,
  ) {
    this.above = new Uint32Array(width + 8);
    this.current = new Uint32Array(width + 8);
  }

  /** Goes on to row `y`, of which what it takes to predict from `start` to `end` is read. */
  advance(pixels: Uint32Array, y: int, start: int, end: int): void {
    const from = Math.max(start - 1, 0), above = this.above;
    this.above = this.current;
    this.current = above;
    above.set(pixels.subarray(y * this.width + from, y * this.width + end + 1), from);
  }

  private residual(x: int, predicted: u32): u32 {
    "use inline";
    const pixel = this.current[x], residual = subtracted(pixel, predicted);
    if (!this.replacesColors || pixel > 0xffffff) return residual;
    this.current[x] = predicted & 0xffffff;
    return (residual & BLACK) >>> 0;
  }

  private with(from: int, to: Uint32Array, predict: (l: u8x16, tl: u8x16, t: u8x16, tr: u8x16) => u8x16): void {
    "use inline";
    const d = V.simd128(), above = this.above.subarray(from - 1), row = this.current.subarray(from - 1);
    const at = (i: int): u8x16 =>
      predict(V.as8(V.load(d, row, i)), V.as8(V.load(d, above, i)), V.as8(V.load(d, above, i + 1)), V.as8(V.load(d, above, i + 2)));
    let i = 0;
    if (!this.replacesColors || row.subarray(1, 1 + to.length).every(pixel => pixel > 0xffffff))
      for (; i + 4 <= to.length; i += 4) V.store(to, i, V.as32(V.sub(V.as8(V.load(d, row, i + 1)), at(i))));
    for (; i < to.length; i++) to[i] = this.residual(from + i, V.lane(V.as32(at(i)), 0));
  }

  /** For the pixels from `x` on of the current row, which is row `y` */
  subtract(mode: u8, x: int, y: int, residuals: Uint32Array): void {
    if (x === 0) {
      residuals[0] = this.residual(0, y === 0 ? BLACK : this.above[0]);
      this.above[this.width] = this.current[0];
    }
    const d = V.simd128(), from = Math.max(x, 1), to = residuals.subarray(from - x);
    const mean = (a: u8x16, b: u8x16): u8x16 => averageDown(d, a, b);
    switch (y === 0 ? 1 : mode) {
      case 0:
        return this.with(from, to, (l, tl, t, tr) => V.as8(V.splat32(d, BLACK)));
      case 1:
        return this.with(from, to, (l, tl, t, tr) => l);
      case 2:
        return this.with(from, to, (l, tl, t, tr) => t);
      case 3:
        return this.with(from, to, (l, tl, t, tr) => tr);
      case 4:
        return this.with(from, to, (l, tl, t, tr) => tl);
      case 5:
        return this.with(from, to, (l, tl, t, tr) => mean(mean(l, tr), t));
      case 6:
        return this.with(from, to, (l, tl, t, tr) => mean(l, tl));
      case 7:
        return this.with(from, to, (l, tl, t, tr) => mean(l, t));
      case 8:
        return this.with(from, to, (l, tl, t, tr) => mean(tl, t));
      case 9:
        return this.with(from, to, (l, tl, t, tr) => mean(t, tr));
      case 10:
        return this.with(from, to, (l, tl, t, tr) => mean(mean(l, tl), mean(t, tr)));
      case 11:
        return this.with(from, to, (l, tl, t, tr) => select(l, tl, t));
      case 12:
        return this.with(from, to, (l, tl, t, tr) => gradients(l, tl, t));
    }
    this.with(from, to, (l, tl, t, tr) => halfway(mean(l, t), tl));
  }
}

class Tile implements Value {
  constructor(
    readonly x: u16,
    readonly y: u16,
    readonly width: u16,
    readonly height: u16,
  ) {}
}

/** What is known about blue, green, red or alpha */
class Channel {
  readonly totals = new Totals(1, 94);
  /** For the current tile, by mode */
  readonly residuals: Inline<Uint16Array, 3584> = new Uint16Array(3584);
  private readonly lanes: Inline<Uint8Array, 256> = new Uint8Array(256);
  /** The value that all pixels in and around the current tile have, or -1 */
  flat: i16 = -1;

  constructor(
    readonly shift: Int<0, 24>,
    /**
     * A byte for each pixel of a row of tiles and of the row of pixels above it. Each row has one more byte in front, and behind it the
     * first
     * one of the next row and some padding. Empty if all pixels have the same value
     */
    readonly plane: Lasting<Uint8Array>,
    private readonly stride: usize,
  ) {}

  private get black(): u8 {
    return this.shift === 24 ? 255 : 0;
  }

  private of(mode: Int<0, 13>): View<Uint16Array> {
    return this.residuals.subarray(256 * mode, 256 * mode + 256);
  }

  /** Whether all are `value`, or else none is, in `tile` and `margin` more above it and on either side */
  private inAllRows(tile: Tile, margin: Int<0, 1>, value: u8, isWanted: boolean): boolean {
    "use inline";
    const d = V.simd128(), count = tile.width + 2 * margin;
    for (let row = 1 - margin; row <= tile.height; row++) {
      for (let x = 0, start = row * this.stride + 1 + tile.x - margin; x < count; x += 16) {
        const same = V.equalBits(V.load(d, this.plane, start + x), V.splat8(d, value));
        if (((isWanted ? same ^ 0xffffn : same) & (0xffffn >> u64(Math.max(16 - (count - x), 0) & 15))) !== 0n) return false;
      }
    }
    return true;
  }

  findFlatValue(tile: Tile, firstPixel: u32): void {
    const value = this.plane.length === 0 ? (firstPixel >>> this.shift) & 255 : this.plane[tile.x];
    this.flat = this.plane.length === 0 || this.inAllRows(tile, 1, value, true) ? value : -1;
  }

  hasZero(tile: Tile): boolean {
    return this.plane.length > 0 && !this.inAllRows(tile, 0, 0, false);
  }

  /** What black costs more than the others */
  countFlat<W extends Width>(d: Cpu<W>, tile: Tile): int {
    const fromBlack = (this.flat - this.black) & 255, all = tile.width * tile.height, first = tile.x === 0 && tile.y === 0 ? 1 : 0;
    const inner = (tile.width - (tile.x === 0 ? 1 : 0)) * (tile.height - (tile.y === 0 ? 1 : 0)), residuals = this.residuals;
    residuals[0] += all - first - inner;
    residuals[fromBlack] += first + inner;
    residuals[256] += all - first;
    residuals[256 + fromBlack] += first;
    return fromBlack === 0 ? 0 : this.totals.costOf(d, this.of(0)) - this.totals.costOf(d, this.of(1));
  }

  count<W extends Width>(cpu: Cpu<W>, tile: Tile, prefersLeft: Uint8Array): void {
    "use noinline";
    const { lanes, plane, residuals, stride } = this, d = V.simd128(), mean = (a: u8x16, b: u8x16): u8x16 => averageDown(d, a, b);
    let flat = 0;
    for (let row = 0; row < tile.height; row++) {
      for (let x: int = tile.x; x < tile.x + tile.width; x += 16) {
        const up = row * stride + x, at = up + stride, l = V.load(d, plane, at), here = V.load(d, plane, at + 1);
        const tl = V.load(d, plane, up), t = V.load(d, plane, up + 1), tr = V.load(d, plane, up + 2);
        const put = (mode: Int<0, 13>, predicted: u8x16): void => V.store(lanes, 16 * mode, V.sub(here, predicted));
        const ltl = mean(l, tl), lt = mean(l, t), ttr = mean(t, tr);
        put(0, V.splat8(d, this.black));
        put(1, l);
        put(2, t);
        put(3, tr);
        put(4, tl);
        put(5, mean(mean(l, tr), t));
        put(6, ltl);
        put(7, lt);
        put(8, mean(tl, t));
        put(9, ttr);
        put(10, mean(ltl, ttr));
        put(11, V.choose(V.load(d, prefersLeft, at + 1), l, t));
        put(12, gradients(l, tl, t));
        put(13, halfway(lt, tl));
        const isFirstRow = tile.y + row === 0, first = lanes[isFirstRow ? 0 : 32];
        for (let mode = 0; mode < MODES && isFirstRow; mode++) put(mode, l);
        for (let mode = 0; mode < MODES && x === 0; mode++) lanes[16 * mode] = first;
        const differ = V.or(V.or(V.load(d, lanes, 16), V.load(d, lanes, 32)), V.or(V.load(d, lanes, 48), V.load(d, lanes, 64)));
        const inTile = 0xffffn >> u64(Math.max(16 - (tile.x + tile.width - x), 0) & 15);
        const idle = V.equalBits(differ, V.splat8(d, 0)) & inTile;
        flat += popcount64(idle);
        for (let left = idle; left !== 0n; ) {
          const value = lanes[ctz64(left) & 15], alike = V.equalBits(V.load(d, lanes, 0), V.splat8(d, value)) & left;
          residuals[value] += popcount64(alike);
          left ^= alike;
        }
        for (let left = inTile ^ idle; left !== 0n; left &= left - 1n) {
          const i = ctz64(left) & 15;
          for (const from of [0, 7] as const)
            for (const mode of [0, 1, 2, 3, 4, 5, 6] as const) residuals[256 * (from + mode) + lanes[16 * (from + mode) + i]]++;
        }
      }
    }
    for (let mode = 1; mode < MODES; mode++) residuals[256 * mode] += flat;
  }

  addCosts<W extends Width>(d: Cpu<W>, costs: Float64Array): void {
    for (let mode = 0; mode < MODES; mode++) costs[mode] += this.totals.costOf(d, this.of(mode));
  }

  choose<W extends Width>(d: Cpu<W>, mode: Int<0, 13>): void {
    this.totals.add(d, this.of(this.flat >= 0 ? Math.min(mode, 1) : mode));
    clear(d, this.residuals.subarray(0, this.flat >= 0 ? 512 : 256 * MODES));
  }
}

class Search {
  private readonly channels: Channel[] = [];
  private readonly stride: usize;
  /** All ones where mode 11 goes by the pixel to the left */
  private readonly prefersLeft: Lasting<Uint8Array>;
  private readonly residuals: Inline<Uint32Array, 512> = new Uint32Array(512);
  private readonly costs: Inline<Float64Array, 16> = new Float64Array(16);

  constructor(
    private readonly pixels: Lasting<Uint32Array>,
    private readonly width: u16,
    bits: TileBits,
    private readonly rows: Rows,
  ) {
    const stride = width + 18, size = ((1 << bits) + 1) * stride + 16;
    let differ = 0;
    for (const pixel of pixels) differ |= pixel ^ pixels[0];
    for (const shift of [0, 8, 16, 24] as const)
      this.channels.push(new Channel(shift, newBytes(((differ >>> shift) & 255) !== 0 ? size : 0), stride));
    this.stride = stride;
    this.prefersLeft = newBytes(size);
  }

  /** The row of tiles that starts at `y`. What is not in the image repeats what is next to it. */
  readRows(y: u16, height: u16): void {
    const { stride, width } = this, d = V.simd128(), planes = this.channels.filter(channel => channel.plane.length > 0);
    for (const { plane, shift } of planes) {
      for (let row = 0; row <= height; row++) {
        const start = Math.max(y + row - 1, 0) * width;
        const from = this.pixels.subarray(start, start + width + 1), to = plane.subarray(row * stride + 1);
        const byte = (i: int): u32x4 => V.and(V.shr(V.load(d, from, i), shift), V.splat32(d, 255));
        let x = 0;
        for (; x + 16 <= from.length; x += 16)
          V.store(to, x, V.pack16(V.pack32(byte(x), byte(x + 4)), V.pack32(byte(x + 8), byte(x + 12))));
        for (; x < from.length; x++) to[x] = from[x] >>> shift;
        plane[row * stride] = to[0];
      }
    }
    for (let row = 1; row <= height; row++) {
      for (let at = row * stride, end = at + stride - 1; at + 16 <= end; at += 16) {
        let low = V.splat16(d, 0), high = low;
        for (const { plane } of planes) {
          const tl = V.load(d, plane, at - stride), t = apart(V.load(d, plane, at - stride + 1), tl), l = apart(V.load(d, plane, at), tl);
          low = V.add(low, V.sub(V.widenLow8(t), V.widenLow8(l)));
          high = V.add(high, V.sub(V.widenHigh8(t), V.widenHigh8(l)));
        }
        V.store(this.prefersLeft, at + 1, V.sub(V.splat8(d, 0), V.pack16(V.shr(low, 15), V.shr(high, 15))));
      }
    }
  }

  /** One pixel at a time, as each may change what the next is predicted from */
  private countReplacingColors(tile: Tile): void {
    const { channels, pixels, rows } = this, residuals = this.residuals.subarray(0, tile.width), end = tile.x + tile.width;
    for (let mode = 0; mode < MODES; mode++) {
      if (tile.y > 0) rows.advance(pixels, tile.y - 1, tile.x, end);
      for (let y: int = tile.y; y < tile.y + tile.height; y++) {
        rows.advance(pixels, y, tile.x, end);
        rows.subtract(mode, tile.x, y, residuals);
        for (const channel of channels)
          for (const residual of residuals) channel.residuals[256 * mode + ((residual >>> channel.shift) & 255)]++;
      }
    }
  }

  /** The modes of neighbors that there are not are -1. */
  bestMode<W extends Width>(d: Cpu<W>, tile: Tile, left: i8, above: i8): Int<0, 13> {
    const { channels, costs } = this;
    for (const channel of channels) channel.findFlatValue(tile, this.pixels[0]);
    const isReplacing = this.rows.replacesColors && channels.some(channel => channel.flat < 0) && channels[3].hasZero(tile);
    if (isReplacing) this.countReplacingColors(tile);
    costs.fill(0);
    if (left >= 0) costs[left] -= 15 * ONE_BIT;
    if (above >= 0) costs[above] -= 15 * ONE_BIT;
    for (const channel of channels) {
      if (isReplacing) channel.flat = -1;
      if (channel.flat >= 0) costs[0] += channel.countFlat(d, tile);
      else {
        if (!isReplacing) channel.count(d, tile, this.prefersLeft);
        channel.addCosts(d, costs);
      }
    }
    let best: Int<0, 13> = 0;
    for (let mode = 1; mode < MODES; mode++) if (costs[mode] < costs[best]) best = mode;
    for (const channel of channels) channel.choose(d, best);
    return best;
  }
}

/** Which predictor is for which tile */
export function predict<W extends Width>(
  d: Cpu<W>,
  pixels: Lasting<Uint32Array>,
  width: u16,
  height: u16,
  leastBits: TileBits,
  replacesColors: boolean,
): Tiles {
  const bits = fitted(leastBits, width, height, 1 << 14), rows = new Rows(width, replacesColors), modes = new Tiles(width, height, bits);
  const search = new Search(pixels, width, bits, rows), side = 1 << bits;
  for (let y = 0, at = 0; y < height; y += side) {
    search.readRows(y, Math.min(height - y, side));
    for (let x = 0, left: i8 = -1; x < width; x += side) {
      const tile = new Tile(x, y, Math.min(width - x, side), Math.min(height - y, side));
      left = search.bestMode(d, tile, left, y > 0 ? (modes.pixels[at - modes.perRow] >>> 8) & 15 : -1);
      modes.pixels[at++] = BLACK | (left << 8);
    }
  }
  modes.merge();
  for (let y = 0; y < height; y++) {
    rows.advance(pixels, y, 0, width);
    for (let x = 0, at = (y >> modes.bits) * modes.perRow; x < width; x += 1 << modes.bits)
      rows.subtract(
        (modes.pixels[at++] >>> 8) & 15,
        x,
        y,
        pixels.subarray(y * width + x, y * width + Math.min(x + (1 << modes.bits), width)),
      );
  }
  return modes;
}
