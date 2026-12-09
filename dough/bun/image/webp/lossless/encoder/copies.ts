"use dough";
// Which pixels are copied from earlier ones, and which are in the color cache. From webp/lossless/encoder/{cache,copies}.rs
import * as V from "dough";
import { clz64, either, requires, u64, wrapU64 } from "dough";
import { newBytes, roomFor } from "../../../picture.ts";
import { addCopy, addLiteral, At, costOf } from "./entropy.ts";
import { commonLength, LONGEST, match, SHORTEST } from "./matches.ts";

export type CacheBits = Int<0, 10>;

export function keyOf(argb: u32, bits: CacheBits): Int<0, 1023> {
  "use inline";
  return (Math.imul(argb, 0x1e35a7bd) >>> 22) >> (10 - bits);
}

/**
 * For each pixel, the fewest bits with which it is in the cache, or one more than `most`. A smaller cache has what the largest has if
 * nothing
 * whose key starts the same has come since. A binary tree for 5 bits of a key has a bit for each node, which tells the way last taken.
 */
function bitsNeeded(pixels: Uint32Array, most: CacheBits): Uint8Array {
  const needed = newBytes(pixels.length);
  needed.fill(1);
  if (most === 0) return needed;
  const nodes: Inline<Uint32Array, 32> = new Uint32Array(32), turns: Inline<Uint32Array, 32> = new Uint32Array(32);
  const byNode: Inline<Uint8Array, 64> = new Uint8Array(64), low: Inline<Uint32Array, 32> = new Uint32Array(32);
  const largest: Inline<Uint32Array, 1024> = new Uint32Array(1024);
  for (let leaf = 0; leaf < 32; leaf++) {
    for (let child = 32 | leaf; child > 1; child >>= 1) {
      nodes[leaf] |= 1 << (child >> 1);
      turns[leaf] |= (child & 1) << (child >> 1);
    }
  }
  for (let node = 0; node < 64; node++) byNode[node] = Math.min(most + 1, 32 - Math.clz32((node & 31) | 1) + 5 * (node >> 5));
  let high: u32 = 0, previous: u32 = 0;
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i];
    if (pixel === previous) {
      if (i > 0 && (i & 7) === 0) i += commonLength(pixels.subarray(i), pixels.subarray(i + 1));
      continue;
    }
    previous = pixel;
    const key = keyOf(pixel, 10), a = key >> 5, b = key & 31;
    const changedHigh = ((high ^ turns[a]) & nodes[a]) >>> 0, changedLow = ((low[a] ^ turns[b]) & nodes[b]) >>> 0;
    high = (high ^ changedHigh) >>> 0;
    low[a] ^= changedLow;
    needed[i] =
      either(largest[key] === pixel, byNode[(63 - clz64(wrapU64(u64(changedLow) << 32n) | u64(changedHigh) | 1n)) & 63], most + 1);
    largest[key] = pixel;
  }
  return needed;
}

export class Pixels {
  readonly needed: Lasting<Uint8Array>;

  constructor(
    readonly argb: Lasting<Uint32Array>,
    readonly width: u16,
    readonly mostCacheBits: CacheBits,
  ) {
    this.needed = bitsNeeded(argb, mostCacheBits);
  }

  count(from: int, to: int, cacheBits: CacheBits, histogram: Uint32Array): void {
    requires(histogram.length >= At.End);
    const argb = this.argb.subarray(from, to), needed = this.needed.subarray(from, to);
    for (let i = 0; i < argb.length; i++) {
      if (needed[i] <= cacheBits) histogram[At.Cache + keyOf(argb[i], cacheBits)]++;
      else addLiteral(histogram, argb[i]);
    }
  }
}

export class Copies {
  /** For each where it goes to, and its match */
  private all: Uint32Array = new Uint32Array(64);
  private used: usize = 0;

  push(to: int, found: u32): void {
    if (this.used === this.all.length) {
      const larger = new Uint32Array(roomFor(2 * this.used, 4));
      larger.set(this.all);
      this.all = larger;
    }
    this.all[this.used++] = to;
    this.all[this.used++] = found;
  }

  reverse(): void {
    const all = this.all;
    for (let a = 0, b = this.used - 2; a < b; a += 2, b -= 2)
      [all[a], all[a + 1], all[b], all[b + 1]] = [all[b], all[b + 1], all[a], all[a + 1]];
  }

  /** In the order of the pixels */
  each(pixels: usize, alone: (from: usize, to: usize) => void, copied: (length: Int<0, 4095>, distance: u32) => void): void {
    "use inline";
    const all = this.all.subarray(0, this.used);
    for (let i = 0, start: usize = 0; i <= all.length; i += 2) {
      const end = i < all.length ? all[i] : pixels;
      if (start < end) alone(start, end);
      if (i + 1 >= all.length) return;
      copied(all[i + 1] & LONGEST, all[i + 1] >>> 12);
      start = end + (all[i + 1] & LONGEST);
    }
  }
}

/** What `greedy` looks for, among those above `from`, four at a time */
function bestOfCuts(after: Uint32Array, from: u32, to: u32): u32 {
  const d = V.simd128();
  let best = V.splat32(d, 0), cuts = V.add(V.splat32(d, from), V.u32x4(1, 2, 3, 4));
  for (let at = from; at + 4 <= to; at += 4, cuts = V.add(cuts, V.splat32(d, 4))) {
    const lengths = V.and(V.load(d, after, at), V.splat32(d, LONGEST));
    const reach = V.choose(V.gtSigned(lengths, V.splat32(d, SHORTEST - 1)), lengths, V.splat32(d, 1));
    best = V.max32(best, V.or(V.shl(V.add(cuts, reach), 16), V.sub(V.splat32(d, 65535), cuts)));
  }
  best = V.max32(best, V.pick32(best, 2, 3, 0, 1));
  return V.lane(V.max32(best, V.pick32(best, 1, 0, 3, 2)), 0);
}

/** Cuts each match where the one that follows gets farthest. The earlier cut wins among equals. */
export function greedy(matches: Uint32Array): Copies {
  const copies = new Copies(), reach = (next: u32): u16 => ((next & LONGEST) >= SHORTEST ? next & LONGEST : 1);
  for (let at = 0, length = 1; at < matches.length; at += length, length = 1) {
    const found = matches[at], after = matches.subarray(at + 1);
    if ((found & LONGEST) < SHORTEST || (after.length > 0 && reach(after[0]) >= after.length)) continue;
    let best: u32 = 0, cut = Math.min(found & LONGEST, after.length);
    if (cut >= 16) [best, cut] = [bestOfCuts(after, cut & 3, cut), cut & 3];
    for (; cut >= 1; cut--)
      best = Math.max(best, ((cut + reach(after[cut - 1])) << 16) | (65535 - cut));
    length = 65535 - (best & 0xffff);
    if (length > 1) copies.push(at, match(found >>> 12, length));
  }
  return copies;
}

/** Only from the pixel to the left and from the row above */
export function runs(pixels: Uint32Array, width: u16): Copies {
  const copies = new Copies();
  for (let at = 1; at < pixels.length; ) {
    const lengthAt = (distance: u16): usize =>
      at < distance || pixels[at - distance] !== pixels[at]
        ? 0
        : commonLength(pixels.subarray(at - distance), pixels.subarray(at, at + LONGEST));
    const left = lengthAt(1), above = lengthAt(width), length = Math.max(left, above);
    if (length >= SHORTEST) copies.push(at, match(left >= above ? 1 : width, length));
    at += length >= SHORTEST ? length : 1;
  }
  return copies;
}

/** One way to code an image */
export class Coding {
  constructor(
    readonly copies: Copies,
    readonly cacheBits: CacheBits,
    readonly cost: u64,
  ) {}

  /** Sets `histogram`, which gets the distances in pixels, not their codes. */
  static with(pixels: Pixels, copies: Copies, cacheBits: CacheBits, histogram: Uint32Array): Coding {
    histogram.fill(0);
    copies.each(
      pixels.argb.length,
      (from, to) => pixels.count(from, to, cacheBits, histogram),
      (length, distance) => addCopy(histogram, length, distance),
    );
    return new Coding(copies, cacheBits, costOf(histogram, cacheBits));
  }

  static withBestCache(pixels: Pixels, copies: Copies, best: Uint32Array): Coding {
    const most = pixels.mostCacheBits, { argb, needed } = pixels;
    if (most === 0) return Coding.with(pixels, copies, 0, best);
    // By the number of bits needed, each pixel both as a literal and by its key in the largest cache
    const all = new Uint32Array(At.End * (most + 2)), histogram = all.subarray(At.End * (most + 1));
    const count = (from: usize, to: usize): void => {
      for (let i = from; i < to; i++) {
        const some = all.subarray(At.End * needed[i], At.End * (needed[i] + 1));
        addLiteral(some, argb[i]);
        some[At.Cache + keyOf(argb[i], most)]++;
      }
    };
    copies.each(argb.length, count, (length, distance) => addCopy(histogram, length, distance));
    histogram.fill(0, At.Cache);
    for (let bits = 1; bits <= most; bits++) for (let i = 0; i < At.Cache; i++) histogram[i] += all[At.End * bits + i];
    let cacheBits: CacheBits = 0, least = costOf(histogram, 0);
    best.set(histogram);
    for (let bits = 1; bits <= most; bits++) {
      const hits = all.subarray(At.End * bits);
      for (let i = 0; i < At.Cache; i++) histogram[i] -= hits[i];
      histogram.fill(0, At.Cache);
      for (let key = 0; key < 1 << most; key++) {
        hits[At.Cache + key] += all[At.End * (bits - 1) + At.Cache + key];
        histogram[At.Cache + (key >> (most - bits))] += hits[At.Cache + key];
      }
      const cost = costOf(histogram, bits);
      if (cost >= least) continue;
      [cacheBits, least] = [bits, cost];
      best.set(histogram);
    }
    return new Coding(copies, cacheBits, least);
  }
}
