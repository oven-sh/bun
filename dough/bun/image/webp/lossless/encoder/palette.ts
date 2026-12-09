"use dough";
// Images of up to 256 colors. From webp/lossless/encoder/palette.rs
import * as V from "dough";
import { load32, rotl32, swap32 } from "dough";
import { newBytes, roomFor } from "../../../picture.ts";
import { bundleBits, subsampled } from "../shared.ts";
import { BLACK } from "./predictor.ts";
import { subtracted } from "./tiles.ts";

/** Up to this many colors the transparent black stays in the palette, or the indices would be taken for bundled. */
const STORED_IN_FULL = 17;

export function argbAt(rgba: Uint8Array, at: usize): u32 {
  "use inline";
  const pixel = load32(rgba, at);
  return pixel <= 0xffffff ? 0 : rotl32(swap32(pixel), 24);
}

/** An image that has a byte for each pixel */
export class Indexed {
  constructor(
    readonly bytes: Lasting<Uint8Array>,
    /** What the bytes stand for */
    readonly colors: Lasting<Uint32Array>,
    /** Sorted by color */
    readonly used: u8[],
  ) {}

  /** Unless there are too many colors */
  static from(rgba: Uint8Array): Indexed | null {
    const bytes: Lasting<Uint8Array> = newBytes(rgba.length >>> 2), colors: Lasting<Uint32Array> = new Uint32Array(256), used: u8[] = [];
    // By hash, the color last looked up. It starts with ones that have another hash.
    const recent: Inline<Uint32Array, 2048> = new Uint32Array(2048);
    const indices: Inline<Uint8Array, 2048> = new Uint8Array(2048), d = V.simd128();
    recent[0] = 1;
    for (let i = 0; i < bytes.length; ) {
      const color = argbAt(rgba, 4 * i), key = Math.imul(color, 0x1e35a7bd) >>> 21;
      if (recent[key] !== color) {
        let index = colors.subarray(0, used.length).indexOf(color);
        if (index < 0) {
          if (used.length === 256) return null;
          colors[(index = used.length)] = color;
          used.push(index & 255);
        }
        recent[key] = color;
        indices[key] = index;
      }
      bytes[i++] = indices[key];
      const same = V.as8(V.splat32(d, load32(rgba, 4 * i - 4)));
      for (; i + 4 <= bytes.length && V.isZero(V.xor(V.load(d, rgba, 4 * i), same)); i += 4) bytes.fill(indices[key], i, i + 4);
    }
    used.sort((a, b) => colors[a] - colors[b]);
    return new Indexed(bytes, colors, used);
  }

  pixels(): Uint32Array {
    const { bytes, colors } = this, pixels = new Uint32Array(roomFor(bytes.length, 4));
    for (let i = 0; i < pixels.length; i++) pixels[i] = colors[bytes[i]];
    return pixels;
  }

  private differences(count: int): Uint32Array {
    const { colors, used } = this, made = new Uint32Array(count);
    for (let i = 0; i < count; i++) made[i] = subtracted(colors[used[i]], i > 0 ? colors[used[i - 1]] : 0);
    return made;
  }

  /** Rearranges those that are used so that the differences between one color and the next are small. */
  orderPalette(): void {
    const { colors, used } = this;
    let up = 0, down = 0, end: int = used.length;
    for (const difference of this.differences(end)) {
      down |= difference & 0x808080;
      up |= ((difference & 0x7f7f7f) + 0x7f7f7f) & ~difference;
    }
    if ((up & down) === 0) return;
    const swap = (a: int, b: int): void => {
      [used[a], used[b]] = [used[b], used[a]];
    };
    if (end > STORED_IN_FULL && colors[used[0]] === 0) swap(0, --end);
    for (let next = 0, previous: u32 = 0; next < end; previous = colors[used[next++]]) {
      let nearest = next, least = 1 << 30;
      for (let i = next; i < end; i++) {
        const difference = subtracted(colors[used[i]], previous), channel = (up: u8): u8 => Math.abs((difference << up) >> 24) & 255;
        const distance = 9 * (channel(24) + channel(16) + channel(8)) + channel(0);
        if (distance < least) [nearest, least] = [i, distance];
      }
      swap(next, nearest);
    }
  }

  /** Each color as the difference from the one before. An index behind the end stands for transparent black. */
  storedPalette(): Uint32Array {
    const count = this.used.length;
    return this.differences(count > STORED_IN_FULL && this.colors[this.used[count - 1]] === 0 ? count - 1 : count);
  }

  /** The image of indices into the palette */
  bundled(width: u16, height: u16): Uint32Array {
    const indices = new Uint8Array(256), bits = bundleBits(this.used.length & 511), perRow = subsampled(width, bits), each = 8 >> bits;
    const pixels = new Uint32Array(roomFor(perRow * height, 4));
    for (const [index, byte] of this.used.entries()) indices[byte] = index;
    if (bits === 0) {
      const { bytes } = this, stored: Inline<Uint32Array, 256> = new Uint32Array(256);
      for (let byte = 0; byte < 256; byte++) stored[byte] = BLACK | (indices[byte] << 8);
      for (let i = 0; i < pixels.length; i++) pixels[i] = stored[bytes[i]];
      return pixels;
    }
    pixels.fill(BLACK);
    for (let y = 0; y < height; y++) {
      const row = this.bytes.subarray(y * width, (y + 1) * width), to = pixels.subarray(y * perRow);
      for (let x = 0; x < row.length; x++) to[x >> bits] |= indices[row[x]] << (8 + each * (x & ((1 << bits) - 1)));
    }
    return pixels;
  }
}
