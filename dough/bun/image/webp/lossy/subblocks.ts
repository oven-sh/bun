"use dough";
"use on demand";
// The prediction of 4 by 4 samples, from jsc/bindings/highway_webp_decoder.cpp
import * as V from "dough";
import { either, requires } from "dough";
import { Tile } from "./filter.ts";
import { rowAt } from "./residuals.ts";
import { Mode } from "./tables.ts";

export const NONE = 0x80;
/** By mode, where each sample is found: a lane of the averages of three neighbors, where 15 is that of all, or 16 more for those of two */
export const SOURCES = new Uint8Array([
  15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  5, 6, 7, 8, 5, 6, 7, 8, 5, 6, 7, 8, 5, 6, 7, 8, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0,
  4, 5, 6, 7, 3, 4, 5, 6, 2, 3, 4, 5, 1, 2, 3, 4, 21, 22, 23, 24, 4, 5, 6, 7, 3, 21, 22, 23, 2, 4, 5, 6,
  6, 7, 8, 9, 7, 8, 9, 10, 8, 9, 10, 11, 9, 10, 11, 12, 22, 23, 24, 25, 6, 7, 8, 9, 23, 24, 25, 10, 7, 8, 9, 11,
  20, 4, 5, 6, 19, 3, 20, 4, 18, 2, 19, 3, 17, 1, 18, 2, 19, 2, 18, 1, 18, 1, 17, 0, 17, 0, 16, 16, 16, 16, 16, 16,
]);

/** The edge goes up the left side, around the corner and along the top: L L K J I X A B C D E F G H H. Four rows of four */
function predicted(edge: u8x16, mode: u8): u8x16 {
  "use inline";
  const d = V.simd128(), k = NONE, zero = V.splat8(d, 0), next = V.slide(edge, zero, 1);
  const sum = V.sum8(V.shuffle(edge, V.u8x16(k, k, k, k, k, k, k, k, 1, 2, 3, 4, 6, 7, 8, 9)));
  const after = V.slide(edge, zero, 2), outer = V.sub(V.average8(edge, after), V.and(V.xor(edge, after), V.splat8(d, 1)));
  const ofThree = V.or(V.average8(outer, next), V.as8(V.shl(V.add(sum, V.u64x2(0n, 4n)), 53)));
  const sources = V.load(d, SOURCES, 16 * Math.min(mode, 9));
  const directional = V.or(
    V.shuffle(ofThree, V.add(sources, V.splat8(d, 0x70))),
    V.shuffle(V.average8(edge, next), V.sub(sources, V.splat8(d, 16))),
  );
  const above = V.shuffle(edge, V.u8x16(6, 7, 8, 9, 6, 7, 8, 9, 6, 7, 8, 9, 6, 7, 8, 9));
  const left = V.shuffle(edge, V.u8x16(4, 4, 4, 4, 3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1)), corner = V.shuffle(edge, V.splat8(d, 5));
  const trueMotion = V.subSaturated(V.addSaturated(above, V.subSaturated(left, corner)), V.subSaturated(corner, left));
  return V.choose(V.splat8(d, either(mode === Mode.TrueMotion, 255, 0) & 255), trueMotion, directional);
}

/** `samples` starts with the rows of the macroblock on the left. */
export function reconstructSubblocks(
  above: u8x16,
  aboveRight: u32,
  corner: u8,
  modes: Uint8Array,
  residuals: Uint8Array,
  nonZero: u32,
  samples: Uint8Array,
): void {
  requires(modes.length >= 16 && residuals.length >= 1024 && samples.length >= Tile.Size + 512);
  const d = V.simd128(), k = NONE;
  const beyond = V.shuffle(V.as8(V.u32x4(aboveRight, 0, 0, 0)), V.u8x16(k, k, k, k, k, k, k, k, k, k, 0, 1, 2, 3, 3, k));
  const lastColumn = (block: u8x16): u8x16 => V.shuffle(block, V.u8x16(15, 15, 11, 7, 3, k, k, k, k, k, k, k, k, k, k, k));
  let top = above, before = corner;
  for (let y = 0; y < 4; y++) {
    const at = rowAt(nonZero, y), to = Tile.Size + 4 * Tile.Row * y;
    const left = (i: Int<0, 3>): u8 => samples[Tile.Row * (4 * y + i) + 15], l = left(3);
    const rows = (i: u8): u64x2 => V.as64(V.load(d, residuals, at + 2 * i));
    const block = (edge: u8x16, x: u8, upper: u64x2, lower: u64x2): u8x16 => {
      const p = predicted(edge, modes[4 * y + x]);
      return V.pack16(V.add(V.as16(upper), V.widenLow8(p)), V.add(V.as16(lower), V.widenHigh8(p)));
    };
    const first = V.as8(V.u32x4((l | (l << 8) | (left(2) << 16) | (left(1) << 24)) >>> 0, left(0) | (before << 8), 0, 0));
    const pick = (order: u8x16): u8x16 => V.shuffle(top, order);
    const e0 = V.or(first, pick(V.u8x16(k, k, k, k, k, k, 0, 1, 2, 3, 4, 5, 6, 7, 7, k)));
    const b0 = block(e0, 0, V.zipLow(rows(0), rows(16)), V.zipLow(rows(32), rows(48)));
    const e1 = V.or(lastColumn(b0), pick(V.u8x16(k, k, k, k, k, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11, k)));
    const b1 = block(e1, 1, V.zipHigh(rows(0), rows(16)), V.zipHigh(rows(32), rows(48)));
    const e2 = V.or(lastColumn(b1), pick(V.u8x16(k, k, k, k, k, 7, 8, 9, 10, 11, 12, 13, 14, 15, 15, k)));
    const b2 = block(e2, 2, V.zipLow(rows(8), rows(24)), V.zipLow(rows(40), rows(56)));
    const e3 = V.or(V.or(lastColumn(b2), beyond), pick(V.u8x16(k, k, k, k, k, 11, 12, 13, 14, 15, k, k, k, k, k, k)));
    const b3 = block(e3, 3, V.zipHigh(rows(8), rows(24)), V.zipHigh(rows(40), rows(56)));
    const upper01 = V.as64(V.zipLow(V.as32(b0), V.as32(b1))), upper23 = V.as64(V.zipLow(V.as32(b2), V.as32(b3)));
    const lower01 = V.as64(V.zipHigh(V.as32(b0), V.as32(b1))), lower23 = V.as64(V.zipHigh(V.as32(b2), V.as32(b3)));
    top = V.as8(V.zipHigh(lower01, lower23));
    before = l;
    V.store(samples, to, V.as8(V.zipLow(upper01, upper23)));
    V.store(samples, to + Tile.Row, V.as8(V.zipHigh(upper01, upper23)));
    V.store(samples, to + 2 * Tile.Row, V.as8(V.zipLow(lower01, lower23)));
    V.store(samples, to + 3 * Tile.Row, top);
  }
}
