"use dough";
// From runtime/image/codec_bmp.rs
import * as V from "dough";
import { load16, load32, store32 } from "dough";
import { fail, guard, Picture, roomToFill } from "./picture.ts";

class Channel {
  readonly shift: Int<0, 31>;
  readonly most: u8;

  constructor(mask: u32) {
    this.shift = mask === 0 ? 0 : 31 - Math.clz32(mask & (0 - mask));
    const run = mask >>> this.shift;
    this.most = run > 255 || (run & (run + 1)) !== 0 ? fail() : run;
  }

  of(pixel: u32): u8 {
    const value = (pixel >>> this.shift) & this.most;
    return this.most === 0 ? 255 : this.most === 255 ? value : Math.trunc((value * 255) / this.most);
  }
}

export class Bmp {
  readonly width: u32;
  readonly height: u32;
  private readonly isTopDown: boolean;
  private readonly step: Int<3, 4>;
  private readonly channels: Channel[];

  constructor(private readonly bytes: Lasting<Uint8Array>) {
    if (bytes.length < 54) fail();
    const size = load32(bytes, 14), width = load32(bytes, 18) | 0, height = load32(bytes, 22) | 0;
    const bits = load16(bytes, 28), compression = load32(bytes, 30);
    if (size < 40 || 14 + size > bytes.length || width <= 0 || height === 0 || height === -2147483648) fail();
    if ((bits !== 24 && bits !== 32) || (compression !== 0 && (compression !== 3 || bytes.length < 66))) fail();
    this.width = width;
    this.height = Math.abs(height);
    this.isTopDown = height < 0;
    this.step = bits >> 3;
    const masks: u32[] =
      compression === 0
        ? [0xff0000, 0xff00, 0xff, 0]
        : [load32(bytes, 54), load32(bytes, 58), load32(bytes, 62), size >= 108 ? load32(bytes, 66) : 0];
    this.channels = masks.map(mask => new Channel(mask));
  }

  decode(mostPixels: number): Picture {
    const { bytes, width, height, step } = this, [r, g, b, a] = this.channels;
    guard(width, height, mostPixels);
    const start = load32(bytes, 10), stride = Math.trunc((width * step + 3) / 4) * 4;
    if (start + stride * height > bytes.length) fail();
    const out = roomToFill(4 * width * height), d = V.simd128(), lanes: Inline<Uint8Array, 32> = new Uint8Array(32);
    const areBytes = this.channels.every(it => it.most === 0 || (it.most === 255 && it.shift % 8 === 0 && it.shift < 8 * step));
    for (let i = 0; i < 16; i++) {
      const { most, shift } = this.channels[i & 3];
      [lanes[i], lanes[16 + i]] = [step * (i >> 2) + (shift >> 3), most === 0 ? 255 : 0];
    }
    const order = V.load(d, lanes, 0), missing = V.load(d, lanes, 16);
    for (let y = 0; y < height; y++) {
      const row = bytes.subarray(start + (this.isTopDown ? y : height - 1 - y) * stride);
      const to = out.subarray(4 * y * width, 4 * (y + 1) * width);
      let x = 0;
      for (; areBytes && x + 4 <= width && step * x + 16 <= row.length; x += 4)
        V.store(to, 4 * x, V.or(V.shuffle(V.load(d, row, step * x), order), missing));
      for (; x < width; x++) {
        const pixel = step === 4 ? load32(row, 4 * x) : load16(row, 3 * x) | (row[3 * x + 2] << 16);
        store32(to, 4 * x, (r.of(pixel) | (g.of(pixel) << 8) | (b.of(pixel) << 16) | (a.of(pixel) << 24)) >>> 0);
      }
    }
    return new Picture(out, width, height);
  }
}
