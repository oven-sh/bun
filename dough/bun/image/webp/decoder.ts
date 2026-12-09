"use dough";
// From webp/decoder.rs
import { load16, load32 } from "dough";
import { fail, guard, Picture } from "../picture.ts";
import { decodeLossless } from "./lossless/decoder.ts";
import { decodeLossy } from "./lossy/decoder.ts";
import { Container } from "./riff.ts";
import type { Chunk } from "./riff.ts";

/** The width below the height, or -1 if that has not come yet */
function sizeOf({ image, isLossless, declared }: Chunk): int {
  if (image.length < (isLossless ? 5 : 10)) return -1;
  if (isLossless) {
    const bits = load32(image, 1);
    return image[0] !== 0x2f || bits >>> 29 !== 0 ? fail() : (bits & 0x3fff) + 1 + ((((bits >>> 14) & 0x3fff) + 1) << 16);
  }
  const tag = load32(image, 0) & 0xffffff, width = load16(image, 6) & 0x3fff, height = load16(image, 8) & 0x3fff;
  if (load32(image, 2) >>> 8 !== 0x2a019d || (tag & 0b11001) !== 0b10000 || tag >> 5 >= declared || width === 0 || height === 0) fail();
  return width + (height << 16);
}

export class WebpDecoder {
  readonly width: u32;
  readonly height: u32;
  private readonly container: Container;
  /** An animation or the start of a file has a size all the same. */
  private readonly chunk: Chunk | null;

  constructor(bytes: Lasting<Uint8Array>) {
    const container = new Container(bytes), chunk = container.image(), size = chunk === null ? -1 : sizeOf(chunk);
    if (size < 0 ? !container.hasCanvas : container.hasCanvas && (container.width !== (size & 0xffff) || container.height !== size >> 16))
      fail();
    this.width = size < 0 ? container.width : size & 0xffff;
    this.height = size < 0 ? container.height : size >>> 16;
    this.container = container;
    this.chunk = size < 0 ? null : chunk;
  }

  /** More of the file would not change the size. */
  get isSettled(): boolean {
    return this.chunk !== null || this.container.isAnimated;
  }

  decode(mostPixels: number): Picture {
    const { width, height, chunk } = this;
    guard(width, height, mostPixels);
    if (chunk === null || !this.container.isComplete) fail();
    const [w, h] = [width & 0x7fff, height & 0x7fff];
    const rgba: Lasting<Uint8Array> = chunk.isLossless ? decodeLossless(chunk.image, 5, w, h) : decodeLossy(chunk.image, chunk.alpha, w, h);
    return new Picture(rgba.subarray(0, 4 * width * height), width, height, this.container.profile());
  }
}
