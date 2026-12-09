"use dough";
// A guess at which transforms suit an image. From webp/lossless/encoder/analysis.rs
import * as V from "dough";
import { u64, wrapU64 } from "dough";
import { bits, log2, symbolsCost } from "./entropy.ts";
import type { Indexed } from "./palette.ts";
import { subtracted } from "./tiles.ts";

const enum Part {
  Alpha = 0,
  Green = 256,
  Red = 512,
  Blue = 768,
  RedLessGreen = 1024,
  BlueLessGreen = 1280,
}

class Channels {
  private readonly counts: Inline<Uint32Array, 1536> = new Uint32Array(1536);

  add(pixel: u32, count: u32): void {
    "use inline";
    const counts = this.counts, red = (pixel >>> 16) & 255, green = (pixel >>> 8) & 255, blue = pixel & 255;
    counts[Part.Alpha + (pixel >>> 24)] += count;
    counts[Part.Green + green] += count;
    counts[Part.Red + red] += count;
    counts[Part.Blue + blue] += count;
    counts[Part.RedLessGreen + ((red - green) & 255)] += count;
    counts[Part.BlueLessGreen + ((blue - green) & 255)] += count;
  }

  /** `red` is followed by its blue. */
  cost(red: Part): u64 {
    const of = (part: int): u64 => symbolsCost(this.counts.subarray(part, part + 256));
    return wrapU64(of(Part.Alpha) + of(Part.Green) + of(red) + of(red + 256));
  }

  hasColors(red: Part): boolean {
    return this.counts.subarray(red, red + 512).some((count, i) => count !== 0 && (i & 255) !== 0);
  }
}

/** Those for an image without a palette */
export class Transforms {
  readonly subtractsGreen: boolean;
  readonly predicts: boolean;
  readonly crossesColors: boolean;
  readonly cost: u64;

  /** `tiles` is how many the predictor would have. */
  private constructor(plain: Channels, predicted: Channels, tiles: u32) {
    // At least one of the zeros that were left out is likely to be there.
    predicted.add(0, 1);
    const costs: u64[] = [
      plain.cost(Part.Red),
      wrapU64(predicted.cost(Part.Red) + u64(tiles * (log2(14) & 0x7ffffff))),
      plain.cost(Part.RedLessGreen),
      wrapU64(predicted.cost(Part.RedLessGreen) + u64(tiles * (log2(24) & 0x7ffffff))),
    ];
    let best = 0;
    for (let i = 1; i < 4; i++) if (costs[i] < costs[best]) best = i;
    this.cost = costs[best];
    this.subtractsGreen = best >= 2;
    this.predicts = (best & 1) === 1;
    this.crossesColors = this.predicts && predicted.hasColors(best >= 2 ? Part.RedLessGreen : Part.Red);
  }

  // Pixels that repeat the one before or above are going to be copied.
  static forColors(pixels: Uint32Array, width: u16, tiles: u32): Transforms {
    const plain = new Channels(), predicted = new Channels();
    for (let i = 1; i < pixels.length; i++) {
      const pixel = pixels[i];
      if (pixel === pixels[i - 1] || (i >= width && pixel === pixels[i - width])) continue;
      plain.add(pixel, 1);
      predicted.add(subtracted(pixel, pixels[i - 1]), 1);
    }
    return new Transforms(plain, predicted, tiles);
  }

  /** Unless the palette is better */
  static forBytes({ bytes, colors, used }: Indexed, width: u16, tiles: u32): Transforms | null {
    const plain = new Channels(), predicted = new Channels(), byByte = new Uint32Array(256), byHash = new Uint32Array(256);
    const d = V.simd128();
    for (let i = 1; i < bytes.length; i++) {
      for (; (i & 15) === 0 && i >= width && i + 16 < bytes.length; i += 16) {
        const some = V.load(d, bytes, i);
        if (V.topBits(V.or(V.eq(some, V.load(d, bytes, i - 1)), V.eq(some, V.load(d, bytes, i - width)))) !== 0xffffn) break;
      }
      const byte = bytes[i];
      if (byte === bytes[i - 1] || (i >= width && byte === bytes[i - width])) continue;
      byByte[byte]++;
      predicted.add(subtracted(colors[byte], colors[bytes[i - 1]]), 1);
    }
    for (let i = 0; i < 256; i++) {
      plain.add(colors[i], byByte[i]);
      byHash[Math.imul(colors[i] + (colors[i] >>> 19), 0x39c5fba7) >>> 24] += byByte[i];
    }
    const made = new Transforms(plain, predicted, tiles);
    return made.cost <= wrapU64(symbolsCost(byHash) + bits(8 * used.length)) ? made : null;
  }
}
