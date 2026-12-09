"use dough";
// The first frame. From runtime/image/codec_gif.rs
import * as V from "dough";
import { load16, load32, store32 } from "dough";
import { fail, guard, newBytes, Picture, roomToFill } from "./picture.ts";

/** Where each pass starts, and how it steps. The last is for an image that is not interlaced. */
const PASSES = new Uint8Array([0, 8, 4, 8, 2, 4, 1, 2, 0, 1]);

const SLACK = 16;

/** What the blocks from `start` on hold between them. Zeros follow. */
function joined(bytes: Uint8Array, start: usize): [Lasting<Uint8Array>, usize] {
  const all: Lasting<Uint8Array> = newBytes(bytes.length - start + SLACK);
  let length: usize = 0;
  for (let at = start; at < bytes.length && bytes[at] !== 0; at += 1 + bytes[at]) {
    const block = bytes.subarray(at + 1, at + 1 + bytes[at]);
    all.set(block, length);
    length += block.length;
  }
  return [all, length];
}

export class Gif {
  readonly width: u16;
  readonly height: u16;
  private readonly isInterlaced: boolean;
  private readonly colors: Lasting<Uint8Array>;
  private readonly transparent: int;
  private readonly start: usize;

  constructor(private readonly bytes: Lasting<Uint8Array>) {
    const tableAt = (at: usize, flags: u8): Lasting<Uint8Array> => {
      const end = at + ((flags & 0x80) === 0 ? 0 : 6 << (flags & 7));
      return end > bytes.length ? fail() : bytes.subarray(at, end);
    };
    if (bytes.length < 13) fail();
    const global = tableAt(13, bytes[10]);
    let at = 13 + global.length, transparent = -1;
    while (at + 2 <= bytes.length && bytes[at] === 0x21) {
      at += 2;
      if (bytes[at - 1] === 0xf9 && at + 6 <= bytes.length && bytes[at] === 4 && (bytes[at + 1] & 1) !== 0) transparent = bytes[at + 4];
      for (let length = 1; length !== 0 && at < bytes.length; at += 1 + length) length = bytes[at];
    }
    if (at + 10 > bytes.length || bytes[at] !== 0x2c) fail();
    const local = tableAt(at + 10, bytes[at + 9]);
    this.width = load16(bytes, at + 5);
    this.height = load16(bytes, at + 7);
    this.isInterlaced = (bytes[at + 9] & 0x40) !== 0;
    this.colors = local.length > 0 ? local : global;
    this.transparent = transparent;
    this.start = at + 10 + local.length;
    if (this.width === 0 || this.height === 0 || this.colors.length === 0 || this.start >= bytes.length) fail();
  }

  /** What a code stands for has been written before: what another one stands for, and the byte behind it. */
  private indices(): Lasting<Uint8Array> {
    const pixels = this.width * this.height, out: Lasting<Uint8Array> = roomToFill(pixels + 4096 + SLACK);
    const [data, dataLength] = joined(this.bytes, this.start + 1);
    const starts = new Uint32Array(4096), lengths = new Uint16Array(4096), d = V.simd128();
    const least = Math.max(2, Math.min(this.bytes[this.start], 11)), clear = 1 << least;
    let size: Int<3, 12> = least + 1, free = clear + 2, previous = -1, length = 0;
    for (let position = 0; length < pixels; ) {
      const code = (load32(data, Math.trunc(position / 8)) >>> position % 8) & ((1 << size) - 1);
      position += size;
      if ((position > 8 * dataLength && code === 0) || code === clear + 1) break;
      if (code === clear) {
        [size, free, previous] = [least + 1, clear + 2, -1];
        continue;
      }
      if (code > free || (code === free && previous < 0)) fail();
      const isLatest = code === free, start = length;
      if (previous >= 0 && free < 4096) {
        starts[free] = previous;
        lengths[free++] = start - previous + 1;
        if (free === 1 << size && size < 12) size++;
      }
      previous = start;
      if (code < clear) {
        out[length++] = code;
        continue;
      }
      const from = starts[code], count = lengths[code];
      for (let i = 0; i < count; i += 16) V.store(out, start + i, V.load(d, out, from + i));
      length += count;
      if (isLatest) out[length - 1] = out[from];
    }
    out.fill(Math.max(this.transparent, 0), length, pixels);
    return out.subarray(0, pixels);
  }

  decode(mostPixels: number): Picture {
    const { width, height, colors } = this;
    guard(width, height, mostPixels);
    const indices = this.indices(), out = roomToFill(4 * indices.length), palette: Inline<Uint32Array, 256> = new Uint32Array(256);
    palette.fill(0xff000000);
    for (let i = 0; 3 * i < colors.length; i++) palette[i] |= colors[3 * i] | (colors[3 * i + 1] << 8) | (colors[3 * i + 2] << 16);
    if (this.transparent >= 0) palette[this.transparent] = 0;
    let from = 0;
    for (let pass = this.isInterlaced ? 0 : 8; pass < (this.isInterlaced ? 8 : 10); pass += 2)
      for (let y: int = PASSES[pass]; y < height; y += PASSES[pass + 1], from += width) {
        const row = indices.subarray(from, from + width), to = out.subarray(4 * y * width, 4 * (y + 1) * width);
        for (let x = 0; x < row.length; x++) store32(to, 4 * x, palette[row[x]]);
      }
    return new Picture(out, width, height);
  }
}
