"use dough";
// Pixels to VP8L, as libwebp does it with method 4. From webp/lossless/encoder/mod.rs
import * as V from "dough";
import type { Cpu } from "dough";
import { roomFor } from "../../../picture.ts";
import { bundleBits, subsampled, Transform } from "../shared.ts";
import { Transforms } from "./analysis.ts";
import { Pixels } from "./copies.ts";
import { crossColors, MOST_TILE_BITS } from "./cross-color.ts";
import { fillTables } from "./entropy.ts";
import { finishWith, writeSubimage, writeTiles } from "./image.ts";
import { Quality } from "./matches.ts";
import { argbAt, Indexed } from "./palette.ts";
import { predict } from "./predictor.ts";
import { countTiles, fitted, subtracted } from "./tiles.ts";
import type { TileBits } from "./tiles.ts";
import { BitWriter } from "./writer.ts";

function subtractGreen<W extends Width>(d: Cpu<W>, pixels: Uint32Array): void {
  const greens = V.repeat(d, V.u8x16(1, 128, 1, 128, 5, 128, 5, 128, 9, 128, 9, 128, 13, 128, 13, 128));
  let i = 0;
  for (; i + (d.bytes >> 2) <= pixels.length; i += d.bytes >> 2) {
    const some = V.as8(V.load(d, pixels, i));
    V.store(pixels, i, V.as32(V.sub(some, V.shuffle(some, greens))));
  }
  for (; i < pixels.length; i++) pixels[i] = subtracted(pixels[i], ((pixels[i] >>> 8) & 255) * 0x10001);
}

function toArgb<W extends Width>(d: Cpu<W>, rgba: Uint8Array, pixels: Uint32Array): void {
  const order = V.repeat(d, V.u8x16(2, 1, 0, 3, 6, 5, 4, 7, 10, 9, 8, 11, 14, 13, 12, 15));
  let i = 0;
  for (; i + (d.bytes >> 2) <= pixels.length; i += d.bytes >> 2) {
    const some = V.as32(V.shuffle(V.load(d, rgba, 4 * i), order));
    V.store(pixels, i, V.andNot(some, V.eq(V.shr(some, 24), V.splat32(d, 0))));
  }
  for (; i < pixels.length; i++) pixels[i] = argbAt(rgba, 4 * i);
}

class Stream {
  readonly w = new BitWriter();
  private readonly groupBits: TileBits;
  private readonly transformBits: TileBits;
  /** How many a transform has */
  readonly tiles: u32;

  constructor(
    private readonly width: u16,
    private readonly height: u16,
    private readonly quality: Quality,
    private readonly replacesHiddenColors: boolean,
    hasFewColors: boolean,
  ) {
    fillTables(width * height);
    this.groupBits = fitted(hasFewColors ? 5 : 3, width, height, 2600);
    this.transformBits = Math.min(this.groupBits, MOST_TILE_BITS);
    this.tiles = countTiles(width, height, this.transformBits);
  }

  private start(transform: Transform): void {
    this.w.append(1 | (transform << 1), 3);
  }

  finishWithBytes(image: Indexed): Uint8Array {
    const { height, w, width } = this, count = image.used.length & 511, bundles = bundleBits(count);
    const transforms = bundles > 0 ? null : Transforms.forBytes(image, width, this.tiles);
    if (transforms !== null) return this.finishWithColors(image.pixels(), transforms);
    image.orderPalette();
    const stored: Lasting<Uint32Array> = image.storedPalette();
    this.start(Transform.ColorIndexing);
    w.append((stored.length - 1) & 255, 8);
    writeSubimage(stored, stored.length & 511, Quality.Palette, w);
    w.flag(false);
    const pixels = new Pixels(image.bundled(width, height), subsampled(width, bundles), Math.min(32 - Math.clz32(count), 10));
    return finishWith(w, pixels, height, this.groupBits, this.quality, bundles > 0);
  }

  finishWithColors(pixels: Lasting<Uint32Array>, transforms: Transforms): Uint8Array {
    const { height, quality, w, width } = this;
    if (transforms.subtractsGreen) {
      this.start(Transform.SubtractGreen);
      V.widest(d => subtractGreen(d, pixels));
    }
    if (transforms.predicts) {
      const modes = V.widest(d => predict(d, pixels, width, height, this.transformBits, this.replacesHiddenColors));
      this.start(Transform.Predictor);
      writeTiles(modes, quality, w);
    }
    if (transforms.crossesColors) {
      const widest = V.simd512(), wide = V.simd256(), d = V.simd128(), bits = this.transformBits;
      const tiles =
        widest !== null ? crossColors(widest, V.at256(widest), pixels, width, height, bits)
        : wide !== null ? crossColors(wide, wide, pixels, width, height, bits)
        : crossColors(d, d, pixels, width, height, bits);
      this.start(Transform.CrossColor);
      writeTiles(tiles, quality, w);
    }
    w.flag(false);
    return finishWith(w, new Pixels(pixels, width, 10), height, this.groupBits, quality, false);
  }
}

/** The payload of a `VP8L` chunk */
export function encodeLossless(rgba: Uint8Array, width: u16, height: u16, hasAlpha: boolean): Uint8Array {
  const indexed = Indexed.from(rgba), stream = new Stream(width, height, Quality.Picture, hasAlpha, indexed !== null);
  stream.w.append(0x2f, 8);
  stream.w.append(((width - 1) | ((height - 1) << 14) | (hasAlpha ? 1 << 28 : 0)) >>> 0, 32);
  if (indexed !== null) return stream.finishWithBytes(indexed);
  const pixels: Lasting<Uint32Array> = new Uint32Array(roomFor(width * height, 4));
  V.widest(d => toArgb(d, rgba, pixels));
  return stream.finishWithColors(pixels, Transforms.forColors(pixels, width, stream.tiles));
}

/** An image without a header, of which all channels but green are zero. `used` are the values that it has, in order. */
export function encodeGreen(green: Lasting<Uint8Array>, width: u16, height: u16, used: u8[]): Uint8Array {
  const colors: Lasting<Uint32Array> = new Uint32Array(256);
  for (let i = 0; i < 256; i++) colors[i] = i << 8;
  return new Stream(width, height, Quality.Alpha, false, true).finishWithBytes(new Indexed(green, colors, used.slice()));
}
