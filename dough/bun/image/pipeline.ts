"use dough";
// Decode, change, encode. From runtime/image/{Image,codecs}.rs
import { load16, load32, swap32 } from "dough";
import { Bmp } from "./bmp.ts";
import { orientationOf } from "./exif.ts";
import { Filter, mirrored, modulate, resized, rotated, upsideDown } from "./geometry.ts";
import { Gif } from "./gif.ts";
import { decodeJpeg, JpegDecoder } from "./jpeg/decoder.ts";
import { encodeJpeg } from "./jpeg/encoder.ts";
import { copyOf, fail, Failure, guard, Problem } from "./picture.ts";
import type { Picture } from "./picture.ts";
import { decodePng } from "./png/decoder.ts";
import { encodePng } from "./png/encoder.ts";
import { Quantized } from "./quantize.ts";
import { blurred } from "./thumbhash.ts";
import { WebpDecoder } from "./webp/decoder.ts";
import { encodeWebp } from "./webp/encoder.ts";

export const enum Format {
  Jpeg,
  Png,
  Webp,
  Heic,
  Avif,
  Bmp,
  Tiff,
  Gif,
  Unknown,
}

export const enum Wanted {
  File,
  Size,
  Placeholder,
}

/** When it is carried out, `format`, `width` and `height` are those of the result. */
export type Plan = {
  wanted: Wanted;
  mostPixels: number;
  orients: boolean;
  degrees: u16;
  flips: boolean;
  flops: boolean;
  /** 0 if it is not resized */
  width: u32;
  /** 0 if it follows from the width */
  height: u32;
  filter: Filter;
  fitsInside: boolean;
  neverEnlarges: boolean;
  modulates: boolean;
  brightness: number;
  saturation: number;
  /** Unknown for that of the source */
  format: Format;
  quality: u8;
  isLossless: boolean;
  level: Int<-1, 9>;
  usesPalette: boolean;
  colors: u16;
  dithers: boolean;
  isProgressive: boolean;
  /** Of a JPEG, or -1 */
  mostBytes: int;
};

export const MOST_IN_FILE = 256 << 20;
const NOTHING = new Uint8Array(0);
const TURNS = new Uint16Array([0, 0, 0, 180, 0, 270, 90, 90, 270]);

function has(bytes: Uint8Array, at: usize, text: string): boolean {
  if (at + text.length > bytes.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[at + i] !== text.charCodeAt(i)) return false;
  return true;
}

function brandOf(bytes: Uint8Array): Format {
  let found = Format.Unknown;
  for (let at = 8, end = Math.min(bytes.length, Math.max(16, swap32(load32(bytes, 0)))); at + 4 <= end; at += at === 8 ? 8 : 4) {
    const isAny = (brands: string[]): boolean => brands.some(brand => has(bytes, at, brand));
    if (isAny(["avif", "avis"])) return Format.Avif;
    if (isAny(["heic", "heix", "hevc", "hevx"])) return Format.Heic;
    if (isAny(["mif1", "msf1"])) found = Format.Heic;
  }
  return found;
}

function formatOf(bytes: Uint8Array): Format {
  if (has(bytes, 0, "\xff\xd8\xff")) return Format.Jpeg;
  if (has(bytes, 0, "\x89PNG\r\n\x1a\n")) return Format.Png;
  if (has(bytes, 0, "RIFF") && has(bytes, 8, "WEBP")) return Format.Webp;
  if (has(bytes, 0, "BM")) return Format.Bmp;
  if (has(bytes, 0, "II*\0") || has(bytes, 0, "MM\0*")) return Format.Tiff;
  if (has(bytes, 0, "GIF87a") || has(bytes, 0, "GIF89a")) return Format.Gif;
  return bytes.length >= 16 && has(bytes, 4, "ftyp") ? brandOf(bytes) : Format.Unknown;
}

/** It fails if what has been left out could make a difference. */
function sizeIn(start: Lasting<Uint8Array>, isWhole: boolean, format: Format): u32[] {
  if (format === Format.Jpeg) {
    const { width, height, bytesRead } = new JpegDecoder(start);
    return isWhole || bytesRead <= start.length ? [width, height] : fail();
  }
  if (format === Format.Webp) {
    const { width, height, isSettled } = new WebpDecoder(start);
    return isWhole || isSettled ? [width, height] : fail();
  }
  if (format === Format.Gif) {
    const { width, height } = new Gif(start);
    return [width, height];
  }
  const { width, height } = new Bmp(start);
  return [width, height];
}

function sizeOf(bytes: Uint8Array, format: Format): u32[] {
  if (format === Format.Png) return bytes.length < 24 ? fail() : [swap32(load32(bytes, 16)), swap32(load32(bytes, 20))];
  if (format === Format.Heic || format === Format.Avif || format === Format.Tiff) fail(Problem.UnsupportedOnPlatform);
  for (let length = 2048; ; length *= 8) {
    try {
      return sizeIn(copyOf(bytes.subarray(0, length)), length >= bytes.length, format);
    } catch (e) {
      if (length < bytes.length) continue;
      if (format !== Format.Gif) throw e;
      return bytes.length < 10 ? fail() : [load16(bytes, 6), load16(bytes, 8)];
    }
  }
}

function measure(bytes: Uint8Array, plan: Plan): void {
  const format = formatOf(bytes), isSideways = plan.orients && orientationOf(bytes) > 4;
  const [width, height] = format === Format.Unknown ? fail(Problem.UnknownFormat) : sizeOf(bytes, format);
  if (Math.min(width, height) === 0 || Math.max(width, height) > 0x7fffffff) fail();
  guard(width, height, plan.mostPixels);
  plan.format = format;
  plan.width = isSideways ? height : width;
  plan.height = isSideways ? width : height;
}

function decode(bytes: Lasting<Uint8Array>, format: Format, isSideways: boolean, plan: Plan): Picture {
  const { width, mostPixels } = plan, height = plan.height || width, isTurned = isSideways !== (plan.degrees % 180 === 90);
  if (format === Format.Jpeg) return decodeJpeg(bytes, mostPixels, isTurned ? height : width, isTurned ? width : height);
  if (format === Format.Png) return decodePng(bytes, mostPixels);
  if (format === Format.Webp) return new WebpDecoder(bytes).decode(mostPixels);
  if (format === Format.Bmp) return new Bmp(bytes).decode(mostPixels);
  return format === Format.Gif ? new Gif(bytes).decode(mostPixels) : fail(Problem.UnsupportedOnPlatform);
}

function upright(picture: Picture, orientation: Int<1, 8>): Picture {
  if (orientation === 4) return upsideDown(picture);
  return rotated(orientation === 2 || orientation === 5 || orientation === 7 ? mirrored(picture) : picture, TURNS[orientation]);
}

function fitted(p: Picture, plan: Plan): Picture {
  let width = plan.width;
  let height: u32 = plan.height || Math.min(0x3ffff, Math.max(1, Math.trunc((width * p.height) / Math.max(p.width, 1))));
  if (plan.fitsInside) {
    const scale = Math.min(width / p.width, height / p.height);
    [width, height] = [Math.max(1, Math.round(p.width * scale)) >>> 0, Math.max(1, Math.round(p.height * scale)) >>> 0];
  }
  if (plan.neverEnlarges && (width > p.width || height > p.height)) [width, height] = [p.width, p.height];
  guard(width, Math.max(height, p.height), plan.mostPixels);
  return width === p.width && height === p.height ? p : resized(p, width, height, plan.filter);
}

function changed(picture: Picture, plan: Plan): Picture {
  let p = rotated(picture, plan.degrees);
  if (plan.flips) p = upsideDown(p);
  if (plan.flops) p = mirrored(p);
  if (plan.width > 0) p = fitted(p, plan);
  if (plan.modulates) modulate(p.rgba, plan.brightness, plan.saturation);
  return p;
}

function placeholder(p: Picture): Picture {
  if (p.width <= 100 && p.height <= 100) return blurred(p);
  const ratio = Math.fround(Math.fround(p.width) / Math.fround(p.height));
  const shorter = Math.max(1, Math.round(Math.fround(ratio > 1 ? 100 / ratio : 100 * ratio))) >>> 0;
  return blurred(resized(p, ratio > 1 ? 100 : shorter, ratio > 1 ? shorter : 100, Filter.Box));
}

/** The last that fits, or else the smallest */
function jpegWithin(p: Picture, { quality, isProgressive, mostBytes }: Plan): Uint8Array {
  let best = encodeJpeg(p, quality, isProgressive);
  if (mostBytes < 0 || best.length <= mostBytes) return best;
  for (let i = 0, low = 1, high = quality - 1; i < 5 && low <= high; i++) {
    const middle = (low + high) >> 1, made = encodeJpeg(p, middle & 255, isProgressive), fits = made.length <= mostBytes;
    if (fits) low = middle + 1;
    else high = middle - 1;
    if (fits || made.length < best.length) best = made;
  }
  return best;
}

function encode(p: Picture, plan: Plan): Uint8Array {
  if (plan.format === Format.Jpeg) return jpegWithin(p, plan);
  if (plan.format === Format.Webp) return encodeWebp(p, plan.quality, plan.isLossless);
  if (plan.format !== Format.Png) fail(Problem.UnsupportedOnPlatform);
  if (!plan.usesPalette) return encodePng(p.rgba, p.width, p.height, NOTHING, false, plan.level, p.profile);
  const { indices, palette, hasAlpha } = new Quantized(p, plan.colors, plan.dithers);
  return encodePng(indices, p.width, p.height, palette, hasAlpha, plan.level, p.profile);
}

function result(bytes: Lasting<Uint8Array>, plan: Plan): Uint8Array {
  if (plan.wanted === Wanted.Size) return measure(bytes, plan), NOTHING.slice();
  const format = formatOf(bytes), orientation = plan.orients ? orientationOf(bytes) : 1;
  if (format === Format.Unknown) fail(Problem.UnknownFormat);
  const decoded = upright(decode(bytes, format, orientation > 4, plan), orientation);
  const p = plan.wanted === Wanted.File ? changed(decoded, plan) : placeholder(decoded);
  if (plan.format === Format.Unknown) plan.format = format >= Format.Bmp ? Format.Png : format;
  plan.width = p.width;
  plan.height = p.height;
  return encode(p, plan);
}

/** Null if `plan` has the format and the size now */
export function problemWithSize(bytes: Uint8Array, plan: Plan): Problem | null {
  try {
    return measure(bytes, plan), null;
  } catch (e) {
    if (e instanceof Failure) return e.problem;
    throw e;
  }
}

export function carryOut(bytes: Lasting<Uint8Array>, plan: Plan): Uint8Array | Problem {
  try {
    return result(bytes, plan);
  } catch (e) {
    if (e instanceof Failure) return e.problem;
    throw e;
  }
}
