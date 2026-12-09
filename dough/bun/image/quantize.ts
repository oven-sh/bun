"use dough";
// Median cut, from runtime/image/quantize.rs
import * as V from "dough";
import { load32 } from "dough";
import type { Cpu } from "dough";
import { newBytes, roomFor } from "./picture.ts";
import type { Picture } from "./picture.ts";

class Box {
  readonly widest: Int<0, 3>;
  readonly span: u8;

  constructor(
    pixels: Uint32Array,
    readonly from: u32,
    readonly to: u32,
  ) {
    let least = V.splat8(V.simd128(), 255), most = V.splat8(V.simd128(), 0);
    for (const pixel of pixels.subarray(from, to)) {
      least = V.min8(least, V.as8(V.u32x4(pixel, 0, 0, 0)));
      most = V.max8(most, V.as8(V.u32x4(pixel, 0, 0, 0)));
    }
    const spans = V.lane(V.as32(V.sub(most, least)), 0);
    let widest: Int<0, 3> = 0;
    for (let c = 1; c < 4; c++) if (((spans >>> (8 * c)) & 255) > ((spans >>> (8 * widest)) & 255)) widest = c;
    this.widest = widest;
    this.span = (spans >>> (8 * widest)) & 255;
  }
}

function sortBy(channel: Int<0, 3>, pixels: Uint32Array, room: Uint32Array): void {
  const starts: Inline<Uint32Array, 257> = new Uint32Array(257), shift = 8 * channel;
  for (const pixel of pixels) starts[((pixel >>> shift) & 255) + 1]++;
  for (let i = 1; i < 256; i++) starts[i] += starts[i - 1];
  for (const pixel of pixels) room[starts[(pixel >>> shift) & 255]++] = pixel;
  pixels.set(room.subarray(0, pixels.length));
}

/** Red and green of all colors in pairs, then blue and alpha */
type Spread = Inline<Uint32Array, 512>;

/** The first of those that are nearest */
function nearest<W extends Width>(d: Cpu<W>, colors: Spread, count: Int<1, 256>, numbers: Uint32Array, pixel: u32): u8 {
  const rg = V.as16(V.splat32(d, (pixel & 255) | ((pixel & 0xff00) << 8)));
  const ba = V.as16(V.splat32(d, ((pixel >>> 16) & 255) | ((pixel >>> 24) << 16)));
  let best = V.splat32(d, 0xffffffff);
  for (let i = 0; i < count; i += d.bytes >> 2) {
    const a = V.sub(rg, V.as16(V.load(d, colors, i))), b = V.sub(ba, V.as16(V.load(d, colors, 256 + i)));
    best = V.min32(best, V.or(V.shl(V.add(V.mulAdd16(a, a), V.mulAdd16(b, b)), 8), V.load(d, numbers, i)));
  }
  let least: u32 = 0xffffffff;
  for (let i = 0; i < d.bytes >> 2; i++) least = Math.min(least, V.lane(best, i));
  return least & 255;
}

function diffuse({ rgba, width, height }: Picture, palette: Uint8Array, indices: Uint8Array, find: (pixel: u32) => u8): void {
  const stride = 4 * (width + 2), errors = new Int32Array(roomFor(2 * stride, 4)), wanted: Inline<Int32Array, 4> = new Int32Array(4);
  for (let y = 0; y < height; y++) {
    const step = (y & 1) === 0 ? 1 : -1, here = errors.subarray((y & 1) * stride), below = errors.subarray((~y & 1) * stride);
    for (let x = step > 0 ? 0 : width - 1; x >= 0 && x < width; x += step) {
      let pixel: u32 = 0;
      for (let c = 0; c < 4; c++) {
        wanted[c] = rgba[4 * (y * width + x) + c] + here[4 * (x + 1) + c];
        pixel = (pixel | (Math.max(0, Math.min(wanted[c], 255)) << (8 * c))) >>> 0;
      }
      const index = (indices[y * width + x] = find(pixel));
      for (let c = 0; c < 4; c++) {
        const error = wanted[c] - palette[4 * index + c], at = 4 * (x + 1) + c;
        here[at + 4 * step] += (error * 7) >> 4;
        below[at - 4 * step] += (error * 3) >> 4;
        below[at] += (error * 5) >> 4;
        below[at + 4 * step] += error >> 4;
      }
    }
    here.fill(0, 0, stride);
  }
}

export class Quantized {
  readonly palette: Uint8Array;
  readonly indices: Uint8Array;

  constructor(picture: Picture, mostColors: u16, dithers: boolean) {
    const count = picture.rgba.length >>> 2, pixels = new Uint32Array(roomFor(count, 4)), room = new Uint32Array(roomFor(count, 4));
    for (let i = 0; i < count; i++) pixels[i] = load32(picture.rgba, 4 * i);
    const boxes = [new Box(pixels, 0, count)];
    while (boxes.length < Math.min(mostColors, 256)) {
      const box = boxes.reduce((a, b) => (b.span > a.span ? b : a), boxes[0]), middle = box.from + ((box.to - box.from) >>> 1);
      if (box.span === 0) break;
      sortBy(box.widest, pixels.subarray(box.from, box.to), room);
      boxes[boxes.indexOf(box)] = new Box(pixels, box.from, middle);
      boxes.push(new Box(pixels, middle, box.to));
    }
    const palette = new Uint8Array(4 * boxes.length), indices = newBytes(count);
    for (const [i, { from, to }] of boxes.entries()) {
      for (let c = 0; c < 4; c++) {
        let sum = (to - from) >>> 1;
        for (const pixel of pixels.subarray(from, to)) sum += (pixel >>> (8 * c)) & 255;
        palette[4 * i + c] = Math.trunc(sum / Math.max(to - from, 1));
      }
    }
    const colors: Spread = new Uint32Array(512), numbers: Inline<Uint32Array, 256> = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      const at = 4 * (numbers[i] = Math.min(i, boxes.length - 1));
      colors[i] = palette[at] | (palette[at + 1] << 16);
      colors[256 + i] = palette[at + 2] | (palette[at + 3] << 16);
    }
    V.widest(d => {
      const find = (pixel: u32): u8 => nearest(d, colors, boxes.length, numbers, pixel);
      if (dithers) diffuse(picture, palette, indices, find);
      else for (let i = 0; i < count; i++) indices[i] = find(load32(picture.rgba, 4 * i));
    });
    this.palette = palette;
    this.indices = indices;
  }

  get hasAlpha(): boolean {
    return this.palette.some((c, i) => i % 4 === 3 && c < 255);
  }
}
