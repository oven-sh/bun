"use dough";
// Parameters that are the same within squares of an image. From webp/lossless/encoder/tiles.rs
import { subsampled } from "../shared.ts";

export type TileBits = Int<2, 9>;

export function countTiles(width: u16, height: u16, bits: TileBits): u32 {
  return subsampled(width, bits) * subsampled(height, bits);
}

/** Larger tiles if there would be too many */
export function fitted(bits: TileBits, width: u16, height: u16, most: u16): TileBits {
  let fitting = bits;
  while (fitting < 9 && countTiles(width, height, fitting) > most) fitting++;
  return fitting;
}

/** Each channel modulo 256 */
export function subtracted(a: u32, b: u32): u32 {
  "use inline";
  return ((((a | 0x00ff00ff) - (b & 0xff00ff00)) & 0xff00ff00) | (((a | 0xff00ff00) - (b & 0x00ff00ff)) & 0x00ff00ff)) >>> 0;
}

export class Tiles {
  perRow: u16;
  /** One for each tile */
  pixels: Lasting<Uint32Array>;

  constructor(
    width: u16,
    height: u16,
    public bits: TileBits,
  ) {
    this.perRow = subsampled(width, bits);
    this.pixels = new Uint32Array(countTiles(width, height, bits));
  }

  /** Makes them as large as they can be without changing what they say. */
  merge(): void {
    const { perRow, pixels } = this, rows = Math.trunc(pixels.length / Math.max(perRow, 1)) & 0xffff;
    const isUniform = (mask: int): boolean => {
      for (let y = 0; y < rows; y++)
        for (let x = 0; x < perRow; x++) if (pixels[y * perRow + x] !== pixels[(y & mask) * perRow + (x & mask)]) return false;
      return true;
    };
    let more: Int<0, 7> = 0;
    while (this.bits + more < 9 && isUniform(-2 << more)) more++;
    this.bits += more;
    this.perRow = subsampled(perRow, more);
    this.pixels = new Uint32Array(this.perRow * subsampled(rows, more));
    for (let y = 0, at = 0; y < rows; y += 1 << more)
      for (let x = 0; x < perRow; x += 1 << more) this.pixels[at++] = pixels[y * perRow + x];
  }
}
