"use dough";
// A row of macroblocks on its way to RGBA. From webp/lossy/decoder/planes.rs, webp/alpha/decoder.rs and highway_webp_decoder.cpp
import * as V from "dough";
import type { Cpu } from "dough";
import { fail, newBytes, roomToFill } from "../../picture.ts";
import { decodeLossless } from "../lossless/decoder.ts";
import { Filter, Tile } from "./filter.ts";
import { FilterType } from "./header.ts";

/** What rows are padded to */
const STEP = 32;

export const enum AlphaFilter {
  None,
  Horizontal,
  Vertical,
  Gradient,
}

export function gradient(left: u8, above: u8, aboveLeft: u8): u8 {
  "use inline";
  return Math.max(0, Math.min(left + above - aboveLeft, 255));
}

class Alpha {
  /** Above the first are zeros. */
  readonly row: Lasting<Uint8Array>;
  /** The picture is written over it if it is compressed, for it is then the green of a picture. */
  readonly source: Lasting<Uint8Array>;
  readonly isCompressed: boolean;
  private readonly filter: AlphaFilter;

  constructor(
    chunk: Lasting<Uint8Array>,
    private readonly width: u16,
    height: u16,
  ) {
    if (chunk.length < 2 || chunk[0] >> 4 > 1 || (chunk[0] & 3) > 1 || ((chunk[0] & 3) === 0 && chunk.length - 1 < width * height)) fail();
    this.filter = ((chunk[0] >> 2) & 3) as AlphaFilter;
    this.isCompressed = (chunk[0] & 3) === 1;
    this.source = this.isCompressed ? decodeLossless(chunk.subarray(1), 0, width, height) : chunk.subarray(1);
    this.row = new Uint8Array(width + STEP);
  }

  /** In the place of the row above */
  next(y: int): void {
    const { row, width } = this, step = this.isCompressed ? 4 : 1, from = this.source.subarray(step * width * y + (step >> 2));
    const filter = this.filter === AlphaFilter.Vertical && y === 0 ? AlphaFilter.Horizontal : this.filter;
    let left = row[0], aboveLeft = left;
    if (filter === AlphaFilter.None) for (let x = 0; x < width; x++) row[x] = from[step * x];
    else if (filter === AlphaFilter.Vertical) for (let x = 0; x < width; x++) row[x] += from[step * x];
    else if (filter === AlphaFilter.Horizontal) for (let x = 0; x < width; x++) row[x] = left = (left + from[step * x]) & 255;
    else {
      for (let x = 0; x < width; x++) {
        left = (from[step * x] + gradient(left, row[x], aboveLeft)) & 255;
        aboveLeft = row[x];
        row[x] = left;
      }
    }
  }
}

/**
 * Three parts of one row and a part of the other, plus 2, for the row of pixels near the upper one and that near the lower one. `to` has
 * four parts, for those two of U and of V, each of which starts and ends with what is beyond the picture.
 */
function blend<W extends Width>(d: Cpu<W>, tiles: Uint8Array, upper: u16, lower: u16, count: u16, to: Uint16Array): void {
  const size = to.length >> 2, part = (i: u8): View<Uint16Array> => to.subarray(i * size, (i + 1) * size);
  const upperU = part(0), lowerU = part(1), upperV = part(2), lowerV = part(3);
  for (let x = 1, at: usize = Tile.Size; x <= count; x += 8, at += Tile.Size)
    for (const half of [0, 8] as const) {
      if (half > 0 && d.bytes > 16) break;
      const a = V.widenLow8(V.load(d, tiles, at + upper + half)), b = V.widenLow8(V.load(d, tiles, at + lower + half));
      const sum = V.add(V.add(a, b), V.splat16(d, 2)), nearUpper = V.add(sum, V.add(a, a)), nearLower = V.add(sum, V.add(b, b));
      V.store(half > 0 ? upperV : upperU, x, V.block(nearUpper, 0));
      V.store(half > 0 ? lowerV : lowerU, x, V.block(nearLower, 0));
      if (d.bytes > 16) V.store(upperV, x, V.block(nearUpper, 1));
      if (d.bytes > 16) V.store(lowerV, x, V.block(nearLower, 1));
    }
  for (let at = 0; at < to.length; at += size) {
    to[at] = to[at + 1];
    to[at + count + 1] = to[at + count];
  }
}

/**
 * `y` starts with a row of the first tile. The first of `u` and `v` is left of the picture. A lane of 16 bits is for the two pixels of a
 * sample of chroma.
 */
function toRgba<W extends Width>(d: Cpu<W>, y: Uint8Array, u: Uint16Array, v: Uint16Array, alpha: Uint8Array, out: Uint8Array): void {
  const upperHalf = V.splat16(d, 0xff00), order = V.inEachBlock(d, 0, 8, 1, 9, 2, 10, 3, 11, 4, 12, 5, 13, 6, 14, 7, 15);
  const times = (x: U16<W>, factor: u16): U16<W> => V.mulHigh16(x, V.splat16(d, factor));
  for (let x = 0; 4 * x < out.length; x += d.bytes) {
    const tile = (Tile.Size >> 4) * x, at = x >> 1;
    const luma = V.as16(d.bytes > 16 ? V.evenBlocks(V.load(d, y, tile), V.load(d, y, tile + Tile.Size)) : V.load(d, y, tile));
    const near = (c: Uint16Array): U16<W> => V.mul(V.load(d, c, at + 1), V.splat16(d, 3));
    const mixed = (thrice: U16<W>, c: Uint16Array, i: u8): U16<W> => V.and(V.shl(V.add(thrice, V.load(d, c, at + i)), 4), upperHalf);
    const nearU = near(u), nearV = near(v), y0 = times(V.shl(luma, 8), 19077), y1 = times(V.and(luma, upperHalf), 19077);
    const u0 = mixed(nearU, u, 0), u1 = mixed(nearU, u, 2), v0 = mixed(nearV, v, 0), v1 = mixed(nearV, v, 2);
    const red = (l: U16<W>, cr: U16<W>): U16<W> => V.shrSigned(V.add(V.sub(l, V.splat16(d, 14234)), times(cr, 26149)), 6);
    const green = (l: U16<W>, cb: U16<W>, cr: U16<W>): U16<W> =>
      V.shrSigned(V.sub(V.add(l, V.splat16(d, 8708)), V.add(times(cb, 6419), times(cr, 13320))), 6);
    const blue = (l: U16<W>, cb: U16<W>): U16<W> => V.shr(V.subSaturated16(V.add(l, times(cb, 33050)), V.splat16(d, 17685)), 6);
    const merged = (even: U16<W>, odd: U16<W>): U8<W> => V.shuffle(V.pack16(even, odd), order);
    const r = merged(red(y0, v0), red(y1, v1)), g = merged(green(y0, u0, v0), green(y1, u1, v1)), b = merged(blue(y0, u0), blue(y1, u1));
    const a = V.load(d, alpha, x), rg0 = V.as16(V.zipLow(r, g)), rg1 = V.as16(V.zipHigh(r, g));
    const ba0 = V.as16(V.zipLow(b, a)), ba1 = V.as16(V.zipHigh(b, a));
    const p0 = V.as8(V.zipLow(rg0, ba0)), p1 = V.as8(V.zipHigh(rg0, ba0)), p2 = V.as8(V.zipLow(rg1, ba1)), p3 = V.as8(V.zipHigh(rg1, ba1));
    const put = (i: u8, pixels: U8<W>): void => {
      const to = 4 * x + i * d.bytes;
      if (to + d.bytes <= out.length) V.store(out, to, pixels);
      else if (to < out.length) V.storePart(out, to, pixels, out.length - to);
    };
    put(0, d.bytes > 16 ? V.evenBlocks(p0, p1) : p0);
    put(1, d.bytes > 16 ? V.evenBlocks(p2, p3) : p1);
    put(2, d.bytes > 16 ? V.oddBlocks(p0, p1) : p2);
    put(3, d.bytes > 16 ? V.oddBlocks(p2, p3) : p3);
  }
}

export class Planes {
  readonly pixels: Lasting<Uint8Array>;
  /** One for each macroblock of a row, one in front and one behind */
  readonly tiles: Lasting<Uint8Array>;
  private readonly blended: Lasting<Uint16Array>;
  private readonly alpha: Alpha | null;
  private readonly opaque: Lasting<Uint8Array>;
  private readonly filter = new Filter();
  private rowsDone: int = 0;

  constructor(
    private readonly width: u16,
    private readonly height: u16,
    private readonly filterType: FilterType,
    chunk: Lasting<Uint8Array> | null,
  ) {
    const padded = (width + STEP - 1) & ~(STEP - 1), alpha = chunk === null ? null : new Alpha(chunk, width, height);
    this.tiles = newBytes((((width + 15) >> 4) + 2) * Tile.Size);
    this.blended = new Uint16Array(4 * ((padded >> 1) + STEP));
    this.alpha = alpha;
    this.pixels = alpha !== null && alpha.isCompressed ? alpha.source : roomToFill(4 * width * height);
    this.opaque = new Uint8Array(padded);
    this.opaque.fill(255);
  }

  private convert<W extends Width>(d: Cpu<W>, y: int, end: int): void {
    const { tiles, width, blended, alpha } = this, last = (this.height - 1) >> 1, size = blended.length >> 2;
    const chroma = (row: int): u16 => (Tile.Start + Tile.Chroma + Tile.Row * (row - 8 * y)) & 511;
    for (let row = this.rowsDone; row < end; row++) {
      const isLower = (row & 1) === 0, near = blended.subarray(isLower ? size : 0);
      if (!isLower || row === 0) blend(d, tiles, chroma(row >> 1), chroma(Math.min(last, (row + 1) >> 1)), (width + 1) >> 1, blended);
      alpha?.next(row);
      const luma = tiles.subarray(Tile.Second + Tile.Row * (row - 16 * y));
      const out = this.pixels.subarray(4 * width * row, 4 * width * (row + 1));
      toRgba(d, luma, near, near.subarray(2 * size), alpha?.row ?? this.opaque, out);
    }
  }

  /** All macroblocks of row `y` are in their tiles. */
  finishRow<W extends Width>(d: Cpu<W>, y: int, strengths: Uint32Array): void {
    const tiles = this.tiles, narrow = V.simd128();
    if (this.filterType !== FilterType.None) this.filter.row(d, this.filterType === FilterType.Simple, strengths, tiles, y > 0);
    const end = 16 * (y + 1) < this.height ? 16 * (y + 1) + 1 - Tile.Kept : this.height;
    this.convert(d, y, end);
    this.rowsDone = end;
    for (let at: usize = Tile.Size; at + Tile.Size <= tiles.length; at += Tile.Size) {
      for (const i of [0, 32, 64, 96, 128, 160, 192, 224] as const) V.store(tiles, at + i, V.load(narrow, tiles, at + i + 16 * Tile.Row));
      for (const i of [144, 176, 208, 240] as const) V.store(tiles, at + i, V.load(narrow, tiles, at + i + 8 * Tile.Row));
    }
  }
}
