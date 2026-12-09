"use dough";
// From the samples of each component to pixels. From jpeg/output.rs
import { store32 } from "dough";
import { ceilDiv, fail, newBytes, Picture, roomToFill } from "../picture.ts";
import { GROUP, yccToRgba } from "./colors.ts";
import { Colors, Frame } from "./header.ts";
import { inverseTransform } from "./transforms.ts";

const enum Blend {
  None,
  H2V1,
  H1V2,
  H2V2,
}
/** Room for a copy of the first sample of a row */
const LEFT_MARGIN = 16;
const ROW_SLACK = 64;

function clamped(x: int): u8 {
  return Math.max(0, Math.min(x, 255));
}

/** Rounded */
function times(color: u8, black: u8): u8 {
  "use inline";
  const product = color * black + 128;
  return ((product + (product >> 8)) >> 8) & 255;
}

/** The rows of a component that wait for the conversion of colors */
class Plane {
  /** The row above `top`, then `top` and those below */
  private samples: Lasting<Uint8Array>;
  private top: u32 = 0;
  private readonly upsampled: Lasting<Uint8Array>;

  constructor(
    private readonly blockSize: Int<1, 14>,
    private readonly width: u32,
    private readonly height: u32,
    readonly blend: Blend,
    private readonly h: Int<1, 4>,
    private readonly v: Int<1, 4>,
    private readonly stride: u32,
    private readonly stripHeight: u8,
    imageWidth: u32,
  ) {
    this.samples = newBytes((1 + stripHeight) * stride);
    this.upsampled = newBytes(blend === Blend.None && h === 1 ? 0 : imageWidth + 2);
  }

  /** For several strips at once */
  makeRoom(strips: u32): void {
    const length = (1 + strips * this.stripHeight) * this.stride;
    if (length > this.samples.length) this.samples = newBytes(length);
  }

  /** From so many samples left of row `y` to the end of the last row */
  row(y: int, before: Int<0, 1>): Lasting<Uint8Array> {
    return this.samples.subarray((y + 1 - this.top) * this.stride + LEFT_MARGIN - before);
  }

  put(blocks: Int16Array, count: u32, quant: Int16Array, x: int, y: int): void {
    const size = this.blockSize, out = this.row(y * size, 0).subarray(x * size);
    if (size > 1) return inverseTransform(blocks, count, quant, size, out, this.stride);
    for (let i = 0; i < count; i++) out[i] = clamped(((blocks[64 * i] * quant[0] + 4) >> 3) + 128);
  }

  /** Of the two rows around row `y` of the image */
  farRow(y: u32, before: Int<0, 1>): Lasting<Uint8Array> {
    return this.row(y % 2 === 0 ? Math.max((y >> 1) - 1, 0) : Math.min((y >> 1) + 1, this.height - 1), before);
  }

  fillMargins(): void {
    if (this.blend !== Blend.H2V1 && this.blend !== Blend.H2V2) return;
    const samples = this.samples;
    for (let at = LEFT_MARGIN; at < samples.length; at += this.stride) {
      samples[at - 1] = samples[at];
      samples[at + this.width] = samples[at + this.width - 1];
    }
  }

  advance(keepsLastRow: boolean): void {
    const start = this.stripHeight * this.stride;
    if (keepsLastRow) this.samples.copyWithin(0, start, start + this.stride);
    this.top += this.stripHeight;
  }

  /** One sample for each pixel of row `y` of the image */
  fullRow(y: u32): Lasting<Uint8Array> {
    const { blend, h, v, upsampled: out } = this;
    if (blend === Blend.None && h === 1) return this.row(Math.trunc(y / v), 0);
    if (blend === Blend.None) {
      const row = this.row(Math.trunc(y / v), 0), count = y % v === 0 ? Math.min(this.width, Math.trunc(out.length / h)) : 0;
      let x = 0;
      for (; x < count && x * h + 4 <= out.length; x++) store32(out, x * h, row[x] * 0x01010101);
      for (; x < count; x++) for (let i = 0; i < h; i++) out[x * h + i] = row[x];
    } else if (blend === Blend.H1V2) {
      const near = this.row(y >> 1, 0), far = this.farRow(y, 0), count = Math.min(out.length, near.length, far.length);
      for (let x = 0; x < count; x++) out[x] = (3 * near[x] + far[x] + 1 + (y & 1)) >> 2;
    } else {
      const isTall = blend === Blend.H2V2;
      const near = this.row(isTall ? y >> 1 : y, 1), far = isTall ? this.farRow(y, 1) : near;
      for (let x = 0; 2 * x + 1 < out.length; x++) {
        const middle = 9 * near[x + 1] + 3 * far[x + 1];
        out[2 * x] = (middle + 3 * near[x] + far[x] + (isTall ? 8 : 4)) >> 4;
        out[2 * x + 1] = (middle + 3 * near[x + 2] + far[x + 2] + (isTall ? 7 : 8)) >> 4;
      }
    }
    return out;
  }
}

export class Output {
  private readonly width: u32;
  private readonly height: u32;
  readonly planes: Plane[] = [];
  private readonly stripHeight: u8;
  /** The last row of pixels of a strip needs samples of the next strip. */
  private readonly looksAhead: boolean;
  private stripsDone = 0;
  private rowsDone: u32 = 0;
  private readonly pixels: Lasting<Uint8Array>;

  constructor(
    frame: Frame,
    private readonly colors: Colors,
    eighths: Int<1, 8>,
  ) {
    const scale = Math.min(frame.blockSize, eighths), mcuWidth = frame.mostH * scale, mcuHeight = frame.mostV * scale;
    const mcusWide = frame.sizeIn(1, 1).wide, image = frame.sizeIn(mcuWidth, mcuHeight);
    for (const { h, v } of frame.components) {
      const fits = (size: u8): boolean => mcuWidth % (h * size) === 0 && mcuHeight % (v * size) === 0;
      let size: Int<1, 14> = scale;
      while (size < frame.blockSize && fits(2 * size)) size *= 2;
      if (!fits(size)) fail();
      const plane = frame.sizeIn(h * size, v * size), across = Math.trunc(mcuWidth / (h * size)), down = Math.trunc(mcuHeight / (v * size));
      const isBlended = scale > 1 && across <= 2 && down <= 2 && (across === 1 || plane.wide > 2);
      const stride = LEFT_MARGIN + ceilDiv(mcusWide * h * size, GROUP) * GROUP + ROW_SLACK;
      const blend = isBlended ? ((across - 1 + 2 * (down - 1)) as Blend) : Blend.None;
      this.planes.push(new Plane(size, plane.wide, plane.high, blend, across, down, stride, v * size, ceilDiv(image.wide, GROUP) * GROUP));
    }
    this.width = image.wide;
    this.height = image.high;
    this.stripHeight = mcuHeight;
    this.looksAhead = this.planes.some(plane => plane.blend >= Blend.H1V2);
    this.pixels = roomToFill(4 * (image.wide * image.high + GROUP));
  }

  finishStrip(): void {
    this.convertStrips(1);
    for (const plane of this.planes) plane.advance(this.looksAhead);
  }

  convertStrips(count: u32): void {
    this.stripsDone += count;
    const reached = this.stripsDone * this.stripHeight, end = reached < this.height ? reached - (this.looksAhead ? 1 : 0) : this.height;
    for (const plane of this.planes) plane.fillMargins();
    for (; this.rowsDone < end; this.rowsDone++) this.convertRow(this.rowsDone, this.pixels.subarray(4 * this.rowsDone * this.width));
  }

  private convertYcc(y: u32, out: Uint8Array): void {
    const luma = this.planes[0].fullRow(y), cb = this.planes[1], cr = this.planes[2];
    if (cb.blend === Blend.H2V2 && cr.blend === Blend.H2V2)
      return yccToRgba(luma, cb.row(y >> 1, 1), cb.farRow(y, 1), cr.row(y >> 1, 1), cr.farRow(y, 1), 4, this.width, out);
    const isNarrow = cb.blend === Blend.H2V1 && cr.blend === Blend.H2V1;
    const blue = isNarrow ? cb.row(y, 1) : cb.fullRow(y), red = isNarrow ? cr.row(y, 1) : cr.fullRow(y);
    yccToRgba(luma, blue, blue, red, red, isNarrow ? 2 : 1, this.width, out);
  }

  private convertRow(y: u32, out: Uint8Array): void {
    const { colors, planes, width } = this;
    const put = (x: int, r: u8, g: u8, b: u8): void => store32(out, 4 * x, (r | (g << 8) | (b << 16) | (255 << 24)) >>> 0);
    if (colors === Colors.Ycc || colors === Colors.Ycck) this.convertYcc(y, out);
    if (colors === Colors.Ycc) return;
    const last = planes[planes.length - 1].fullRow(y);
    if (colors === Colors.Gray) for (let x = 0; x < width; x++) put(x, last[x], last[x], last[x]);
    else if (colors === Colors.Ycck)
      for (let x = 0; x < width; x++)
        put(x, times(255 - out[4 * x], last[x]), times(255 - out[4 * x + 1], last[x]), times(255 - out[4 * x + 2], last[x]));
    else {
      const a = planes[0].fullRow(y), b = planes[1].fullRow(y), c = planes[2].fullRow(y);
      if (colors === Colors.Rgb) for (let x = 0; x < width; x++) put(x, a[x], b[x], c[x]);
      else for (let x = 0; x < width; x++) put(x, times(a[x], last[x]), times(b[x], last[x]), times(c[x], last[x]));
    }
  }

  finish(profile: Lasting<Uint8Array> | null): Picture {
    return new Picture(this.pixels.subarray(0, 4 * this.width * this.height), this.width, this.height, profile);
  }
}
