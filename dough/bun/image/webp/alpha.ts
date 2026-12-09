"use dough";
// The alpha channel, filtered or not, whichever is smaller. From webp/alpha/encoder.rs
import * as V from "dough";
import type { Cpu } from "dough";
import { gradients } from "../lanes.ts";
import { roomToFill } from "../picture.ts";
import { encodeGreen } from "./lossless/encoder/index.ts";
import { AlphaFilter, gradient } from "./lossy/planes.ts";

function valuesIn(samples: Uint8Array): u8[] {
  // By the highest bit and the lowest four, a bit for each value of the three between
  const seen: Inline<Uint8Array, 32> = new Uint8Array(32), used: u8[] = [], d = V.simd128();
  const bits = V.u8x16(1, 2, 4, 8, 16, 32, 64, 128, 0, 0, 0, 0, 0, 0, 0, 0), outer = V.splat8(d, 0x8f);
  for (let at = 0; at < samples.length; ) {
    const low = V.load(d, seen, 0), high = V.load(d, seen, 16);
    for (; at + 16 <= samples.length; at += 16) {
      const some = V.load(d, samples, at), index = V.and(some, outer);
      const known = V.or(V.shuffle(low, index), V.shuffle(high, V.xor(index, V.splat8(d, 0x80))));
      if (!V.isZero(V.andNot(V.shuffle(bits, V.and(V.as8(V.shr(V.as16(some), 4)), V.splat8(d, 7))), known))) break;
    }
    for (const sample of samples.subarray(at, at + 16)) seen[((sample >> 7) << 4) | (sample & 15)] |= 1 << ((sample >> 4) & 7);
    at += 16;
  }
  for (let it = 0; it < 256; it++) if (((seen[((it >> 7) << 4) | (it & 15)] >> ((it >> 4) & 7)) & 1) !== 0) used.push(it);
  return used;
}

function chunk(samples: Lasting<Uint8Array>, width: u16, height: u16, used: u8[], filter: AlphaFilter): Uint8Array {
  const compressed = encodeGreen(samples, width, height, used), isRaw = compressed.length > samples.length;
  const made = roomToFill(1 + Math.min(compressed.length, samples.length));
  made[0] = (isRaw ? 0 : 1) | (filter << 2);
  if (isRaw) made.set(samples, 1);
  else made.set(compressed, 1);
  return made;
}

function likelyBestFilter(alpha: Uint8Array, width: u16, height: u16): AlphaFilter {
  // For each filter a bit for each sixteenth of the range that a prediction is off by
  const seen = new Uint16Array(4);
  for (let y = 2; y < height - 1; y += 2) {
    const row = alpha.subarray(y * width, (y + 1) * width), above = alpha.subarray((y - 1) * width, y * width);
    for (let x = 2, mean = row[0]; x < width - 1; x += 2) {
      const sample = row[x], bit = (predicted: u8): int => 1 << (Math.abs(sample - predicted) >> 4);
      seen[0] |= bit(mean);
      seen[1] |= bit(row[x - 1]);
      seen[2] |= bit(above[x]);
      seen[3] |= bit(gradient(row[x - 1], above[x], above[x - 1]));
      mean = ((3 * mean + sample + 2) >> 2) & 255;
    }
  }
  let best = 0, least = 1000;
  for (let filter = 0; filter < 4; filter++) {
    let score = 0;
    for (let bit = 0; bit < 16; bit++) score += bit * ((seen[filter] >> bit) & 1);
    if (score < least) [best, least] = [filter, score];
  }
  return (best & 3) as AlphaFilter;
}

function filtered<W extends Width>(d: Cpu<W>, alpha: Uint8Array, width: u16, filter: AlphaFilter): Uint8Array {
  const made = roomToFill(alpha.length);
  for (let start = 0; start < alpha.length; start += width) {
    const row = alpha.subarray(start, start + width), above = alpha.subarray(Math.max(start - width, 0)), to = made.subarray(start);
    const how = start === 0 ? AlphaFilter.Horizontal : filter;
    to[0] = row[0] - (start === 0 ? 0 : above[0]);
    let x = 1;
    for (; x + d.bytes <= row.length; x += d.bytes) {
      const left = V.load(d, row, x - 1), up = V.load(d, above, x);
      const predicted =
        how === AlphaFilter.Horizontal ? left : how === AlphaFilter.Vertical ? up : gradients(left, V.load(d, above, x - 1), up);
      V.store(to, x, V.sub(V.load(d, row, x), predicted));
    }
    for (; x < row.length; x++) {
      const left = row[x - 1], up = above[x];
      to[x] = row[x] - (how === AlphaFilter.Horizontal ? left : how === AlphaFilter.Vertical ? up : gradient(left, up, above[x - 1]));
    }
  }
  return made;
}

function alphaOf(rgba: Uint8Array): Uint8Array {
  const alpha = roomToFill(rgba.length >>> 2), d = V.simd128(), four = (i: int): u32x4 => V.shr(V.as32(V.load(d, rgba, 4 * i)), 24);
  let i = 0;
  for (; i + 16 <= alpha.length; i += 16) V.store(alpha, i, V.pack16(V.pack32(four(i), four(i + 4)), V.pack32(four(i + 8), four(i + 12))));
  for (; i < alpha.length; i++) alpha[i] = rgba[4 * i + 3];
  return alpha;
}

/** The payload of an `ALPH` chunk */
export function encodeAlpha(rgba: Uint8Array, width: u16, height: u16): Uint8Array {
  const alpha: Lasting<Uint8Array> = alphaOf(rgba);
  const used = valuesIn(alpha), filter = used.length <= 16 ? AlphaFilter.None : likelyBestFilter(alpha, width, height);
  const plain = chunk(alpha, width, height, used, AlphaFilter.None);
  if (filter === AlphaFilter.None) return plain;
  const residuals: Lasting<Uint8Array> = V.widest<Uint8Array>(d => filtered(d, alpha, width, filter));
  const other = chunk(residuals, width, height, valuesIn(residuals), filter);
  if (other.length < plain.length) return other;
  return plain;
}
