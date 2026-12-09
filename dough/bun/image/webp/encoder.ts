"use dough";
// With the settings of libwebp's simple interface. From webp/encoder.rs
import * as V from "dough";
import { fail, Problem } from "../picture.ts";
import type { Picture } from "../picture.ts";
import { encodeAlpha } from "./alpha.ts";
import { encodeLossless } from "./lossless/encoder/index.ts";
import { encodeLossy } from "./lossy/encoder.ts";
import { wrap } from "./riff.ts";

function isOpaque(rgba: Uint8Array): boolean {
  const d = V.simd128();
  let at = 0;
  for (; at + 64 <= rgba.length; at += 64) {
    const all = V.and(V.and(V.load(d, rgba, at), V.load(d, rgba, at + 16)), V.and(V.load(d, rgba, at + 32), V.load(d, rgba, at + 48)));
    if ((V.equalBits(all, V.splat8(d, 255)) & 0x8888n) !== 0x8888n) return false;
  }
  return rgba.subarray(at).every((byte, i) => byte === 255 || (i & 3) !== 3);
}

export function encodeWebp(p: Picture, quality: u8, isLossless: boolean): Uint8Array {
  const { width, height } = p;
  if (width < 1 || height < 1 || width > 16383 || height > 16383) fail(Problem.EncodeFailed);
  const nothing: Lasting<Uint8Array> = new Uint8Array(0), profile = p.profile ?? nothing;
  const rgba = p.rgba.subarray(0, 4 * width * height), hasAlpha = !isOpaque(rgba);
  if (isLossless) return wrap(width, height, hasAlpha, true, encodeLossless(rgba, width, height, hasAlpha), nothing, profile);
  const image = encodeLossy(p, hasAlpha, quality);
  if (!hasAlpha) return wrap(width, height, false, false, image, nothing, profile);
  return wrap(width, height, true, false, image, encodeAlpha(rgba, width, height), profile);
}
