"use dough";
// From webp/lossy/decoder/{mod,modes,reconstruct}.rs
import * as V from "dough";
import { int, load32, requires, store32 } from "dough";
import type { Cpu } from "dough";
import { fail } from "../../picture.ts";
import { Tile } from "./filter.ts";
import { Parameters } from "./header.ts";
import { Planes } from "./planes.ts";
import { Residuals } from "./residuals.ts";
import { reconstructSubblocks } from "./subblocks.ts";
import { Mode, MODE_PROBABILITIES } from "./tables.ts";

/** What counts as being above the picture, and to its left */
const ABOVE = 127;
const LEFT = 129;

/** What the first partition says about a macroblock */
const enum Said {
  Modes = 0,
  Segment = 16,
  IsSkipped,
  IsWhole,
  ChromaMode,
  Size = 32,
}

/** Of a row of macroblocks, in the place of the row above */
function readModes<W extends Width>(d: Cpu<W>, parameters: Parameters, row: Uint8Array): void {
  "use noinline";
  const { segmentProbabilities: segments, hasSegmentMap, skipProbability } = parameters;
  const left: Inline<Uint8Array, 4> = new Uint8Array(4);
  requires(MODE_PROBABILITIES.length >= 900);
  parameters.modes.lend((read, decide) => {
    "use inline";
    const bit = (probability: u8): Int<0, 1> => {
      "use inline";
      let found: Int<0, 1> = 0;
      decide(probability, isSet => void (found = isSet ? 1 : 0));
      return found;
    };
    const subblockMode = (at: Int<0, 891>): Mode => {
      "use inline";
      const on = (node: u8): boolean => read(MODE_PROBABILITIES[at + node]);
      if (!on(0)) return Mode.Dc;
      if (!on(1)) return Mode.TrueMotion;
      if (!on(2)) return Mode.Vertical;
      if (!on(3)) return !on(4) ? Mode.Horizontal : !on(5) ? Mode.RightDown : Mode.VerticalRight;
      if (!on(6)) return Mode.LeftDown;
      if (!on(7)) return Mode.VerticalLeft;
      return !on(8) ? Mode.HorizontalDown : Mode.HorizontalUp;
    };
    for (let at = 0; at + Said.Size <= row.length; at += Said.Size) {
      if (hasSegmentMap) {
        const high = bit(segments[0]);
        row[at + Said.Segment] = 2 * high + bit(segments[1 + high]);
      }
      if (skipProbability >= 0) row[at + Said.IsSkipped] = bit(skipProbability);
      const isWhole = read(145);
      row[at + Said.IsWhole] = isWhole ? 1 : 0;
      if (isWhole) {
        // DC, vertical, horizontal, TrueMotion
        const high = bit(156), all = Math.imul((0x01030200 >>> (16 * high + 8 * bit(163 - 35 * high))) & 3, 0x01010101) >>> 0;
        store32(row, at, all);
        store32(row, at + 12, all);
        store32(left, 0, all);
      }
      for (let i = 0; i < 16 && !isWhole; i++)
        row[at + i] = left[i >> 2] = subblockMode(Math.min(90 * row[at + ((i + 12) & 15)] + 9 * left[i >> 2], 891));
      row[at + Said.ChromaMode] = !read(142) ? Mode.Dc : !read(114) ? Mode.Vertical : read(183) ? Mode.TrueMotion : Mode.Horizontal;
    }
  });
}

/** For 16 rows of luma, or 8 of U beside V. `rows` starts with those on the left. A bit of `nonZero` is for a block of `residuals`. */
function predict(
  mode: Mode,
  isLuma: boolean,
  rows: Uint8Array,
  above: u8x16,
  aboveLeft: u8x16,
  hasAbove: boolean,
  hasLeft: boolean,
  residuals: Uint8Array,
  nonZero: u32,
): void {
  "use inline";
  requires(rows.length >= Tile.Size + 496 && residuals.length >= 512);
  const d = V.simd128(), zero = V.splat8(d, 0), count = isLuma ? 16 : 8;
  const last = isLuma ? V.splat8(d, 15) : V.u8x16(7, 7, 7, 7, 7, 7, 7, 7, 15, 15, 15, 15, 15, 15, 15, 15);
  const each = (make: (left: u8x16) => u8x16): void => {
    for (let first = 0; first < count; first += 4) {
      const hasResiduals = ((nonZero >>> first) & 15) !== 0;
      for (const i of [0, 1, 2, 3] as const) {
        const row = first + i, p = make(V.shuffle(V.load(d, rows, Tile.Row * row), last));
        const added = (half: u8x16, at: u8): u16x8 => V.add(V.as16(half), V.as16(V.load(d, residuals, 32 * row + at)));
        V.store(rows, Tile.Size + Tile.Row * row, hasResiduals ? V.pack16(added(V.zipLow(p, zero), 0), added(V.zipHigh(p, zero), 16)) : p);
      }
    }
  };
  if (mode === Mode.Horizontal) return each(left => left);
  if (mode === Mode.Vertical) return each(left => above);
  const corner = V.shuffle(aboveLeft, last);
  if (mode === Mode.TrueMotion)
    return each(left => V.subSaturated(V.addSaturated(above, V.subSaturated(left, corner)), V.subSaturated(corner, left)));
  let lefts = V.splat64(d, 0n);
  for (let row = 0; row < count; row++) lefts = V.add(lefts, V.shr(V.as64(V.load(d, rows, Tile.Row * row)), 56));
  const sums = V.sum8(above), top = (i: u8): int => int(V.lane(sums, i) & 0xffffn), side = (i: u8): int => int(V.lane(lefts, i) & 0xffffn);
  const average = (a: int, l: int, n: u8): u8 => {
    const twice = hasAbove ? a + (hasLeft ? l : a) : 2 * l;
    return hasAbove || hasLeft ? Math.trunc((twice + n) / (2 * n)) & 255 : 128;
  };
  const u = isLuma ? average(top(0) + top(1), side(1), 16) : average(top(0), side(0), 8), v = isLuma ? u : average(top(1), side(1), 8);
  const both = V.as8(V.zipLow(V.as64(V.splat8(d, u)), V.as64(V.splat8(d, v))));
  each(left => both);
}

/** `alpha` is what the ALPH chunk holds. */
export function decodeLossy(bytes: Lasting<Uint8Array>, alpha: Lasting<Uint8Array> | null, width: u16, height: u16): Lasting<Uint8Array> {
  const wide = V.simd256();
  return wide !== null ? decode(wide, bytes, alpha, width, height) : decode(V.simd128(), bytes, alpha, width, height);
}

function decode<W extends Width>(
  cpu: Cpu<W>,
  bytes: Lasting<Uint8Array>,
  alpha: Lasting<Uint8Array> | null,
  width: u16,
  height: u16,
): Lasting<Uint8Array> {
  const columns = (width + 15) >> 4, rows = (height + 15) >> 4, d = V.simd128();
  const parameters = new Parameters(bytes, columns * rows), planes = new Planes(width, height, parameters.filterType, alpha);
  const partitions = parameters.partitions, residuals = new Residuals(Residuals.newWork(cpu)), row = new Uint8Array(Said.Size * columns);
  // What a macroblock leaves to the one below: its last row of luma and of chroma, and its context
  const bottoms = new Uint8Array(32 * columns), contexts = new Uint8Array(32 * columns);
  const strengths = new Uint32Array(columns);
  bottoms.fill(ABOVE);
  planes.tiles.fill(LEFT, 0, Tile.Size);
  for (let y = 0; y < rows; y++) {
    const tokens = partitions[y & (partitions.length - 1)];
    let lumaBefore = V.splat8(d, y > 0 ? LEFT : ABOVE), chromaBefore = lumaBefore;
    residuals.left.fill(0);
    readModes(cpu, parameters, row);
    for (let x = 0; x < columns; x++) {
      const said = row.subarray(Said.Size * x, Said.Size * (x + 1)), above = contexts.subarray(32 * x, 32 * (x + 1));
      const segment = said[Said.Segment] & 3, isWhole = said[Said.IsWhole] !== 0;
      if (said[Said.IsSkipped] !== 0) residuals.skip(isWhole, above);
      else residuals.read(cpu, tokens, parameters.pairs, parameters.quantizers.subarray(8 * segment), isWhole, above);
      strengths[x] = parameters.strengths[2 * segment + (isWhole ? 0 : 1)] | (residuals.nonZero !== 0 ? 1 << 24 : 0);
      const luma = V.load(d, bottoms, 32 * x), chroma = V.load(d, bottoms, 32 * x + 16);
      const samples = planes.tiles.subarray(Tile.Size * x + Tile.Start, Tile.Size * (x + 2)), { work: added, nonZero } = residuals;
      if (isWhole) predict(said[0] as Mode, true, samples, luma, lumaBefore, y > 0, x > 0, added, nonZero);
      else {
        const beyond = x + 1 < columns ? load32(bottoms, 32 * (x + 1)) : V.lane(luma, 15) * 0x01010101;
        reconstructSubblocks(luma, beyond, V.lane(lumaBefore, 15), said, added, nonZero, samples);
      }
      const mode = said[Said.ChromaMode] as Mode;
      predict(mode, false, samples.subarray(Tile.Chroma), chroma, chromaBefore, y > 0, x > 0, added.subarray(512), nonZero >>> 16);
      [lumaBefore, chromaBefore] = [luma, chroma];
      V.store(bottoms, 32 * x, V.load(d, samples, Tile.Size + 15 * Tile.Row));
      V.store(bottoms, 32 * x + 16, V.load(d, samples, Tile.Size + 7 * Tile.Row + Tile.Chroma));
    }
    if (parameters.modes.isPastEnd || tokens.isPastEnd) fail();
    planes.finishRow(cpu, y, strengths);
  }
  return planes.pixels;
}
