"use dough";
// For each pixel, from where before it the longest run of pixels can be copied. From webp/lossless/encoder/matches/*.rs
import * as V from "dough";
import { ctz64, either, requires, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { newBytes, roomFor } from "../../../picture.ts";
import { NEIGHBORS } from "../shared.ts";
import { distanceCode } from "./entropy.ts";

/** How hard to try, from 0 to 100 */
export const enum Quality {
  Palette = 20,
  Alpha = 32,
  Picture = 70,
}

/** A match has its length in these bits, and its distance above them. */
export const LONGEST = 4095;
/** A shorter copy tends to take more bits than the pixels. */
export const SHORTEST = 4;
const FARTHEST = (1 << 20) - 120;
const LONG_ENOUGH = 256;
const WINDOW = 64;
/** How many positions before it is needed the processor is told of what it is unlikely to have at hand */
const AHEAD = 16;
const TAG = 0xff000000;
const MANY = 63;
/** At least as many as are tried */
const CANDIDATES = 64;
const ALL = 0xffffffffffffffffn;

export function match(distance: int, length: int): u32 {
  "use inline";
  return ((distance << 12) | length) >>> 0;
}

/** The first 32 are the same. So many are, at least. */
function commonBlocks(a: Uint32Array, b: Uint32Array, most: usize): usize {
  "use noinline";
  return V.widest<usize>(d => {
    const step = d.bytes >> 2, differ = (at: usize) => V.xor(V.load(d, a, at), V.load(d, b, at));
    let n: usize = 32;
    while (n + 2 * step <= most && V.isZero(V.or(differ(n), differ(n + step)))) n += 2 * step;
    return n;
  });
}

/** How many pixels they start with in common */
export function commonLength(a: Uint32Array, b: Uint32Array): usize {
  "use inline";
  const d = V.simd128(), most = Math.min(a.length, b.length);
  let n = 0;
  for (; n + 4 <= most; n += 4) {
    const same = V.topBits32(V.eq(V.load(d, a, n), V.load(d, b, n)));
    if (same !== 15n) return n + (ctz64(same ^ 15n) & 3);
    if (n === 28) n = commonBlocks(a, b, most) - 4;
  }
  while (n < most && a[n] === b[n]) n++;
  return n;
}

function hash(first: u32, second: u32): Int<0, 262143> {
  "use inline";
  return (Math.imul(first, 0x5bd1e996) + Math.imul(second, 0xc6a4a793)) >>> 14;
}

/**
 * Calls `found` with each position that can be copied from or to, the hash of what starts there, and the pixel that follows what the hash
 * covers. It may stop anywhere from `end` on.
 */
function eachHash(pixels: Uint32Array, end: usize, found: (at: u32, hash: Int<0, 262143>, next: u32) => void): void {
  "use inline";
  for (let at = 0; at < end && at + 1 < pixels.length; ) {
    const first = pixels[at], second = pixels[at + 1], third = at + 2 < pixels.length ? pixels[at + 2] : 0;
    if (first !== second || third !== first || at + 2 >= pixels.length) {
      found(at++ >>> 0, hash(first, second), third);
      continue;
    }
    // In a run all pairs are the same, so how much of it is left takes the place of the second pixel.
    const run = commonLength(pixels.subarray(at + 1), pixels.subarray(at + 2));
    const next = at + 2 + run < pixels.length ? pixels[at + 2 + run] : 0;
    at += Math.max(run - LONGEST, 0);
    for (let left = Math.min(run, LONGEST); left > 0; left--) found(at++ >>> 0, hash(first, left), next);
  }
}

/** It takes longer to clear a table for all hashes than to look for room in one for those that there are. Whether all have found room */
function linkFew(pixels: Uint32Array, links: Uint32Array): boolean {
  const homes = 2 * (pixels.length & 4095), last = new Uint32Array(homes + 64);
  let isComplete = true;
  eachHash(pixels, pixels.length, (at, hash, next) => {
    const home = (hash * homes) >>> 18;
    let i = home;
    while (i < home + 64 && last[i] !== 0 && last[i] >>> 12 !== hash) i++;
    if (i === home + 64) return void (isComplete = false);
    links[at] = last[i] & 4095;
    last[i] = (hash << 12) | (at + 1);
  });
  return isComplete;
}

/** For each position, one more than the last position before it with the same hash, or 0 */
function linksOf(pixels: Uint32Array): Uint32Array {
  const links = new Uint32Array(roomFor(pixels.length, 4));
  if (pixels.length < 4096 && linkFew(pixels, links)) return links;
  const last = new Uint32Array(1 << 18);
  eachHash(pixels, pixels.length, (at, hash, next) => {
    links[at] = last[hash];
    last[hash] = at + 1;
  });
  return links;
}

/** The positions with the same hash next to each other, for when there are many of them to look at */
class Buckets {
  /** What the positions are counted from */
  private start: usize = 0;
  /** A tag for the pixel that follows what the hash covers in the highest byte, and the position. In a bucket the last comes first. */
  private readonly entries: Lasting<Uint32Array>;
  /** By position, the index after that of its entry, and how many more entries the bucket has from there on, at most `MANY` */
  private readonly ranks: Lasting<Uint32Array>;
  private readonly byHash: Lasting<Uint32Array> = new Uint32Array(1 << 18);

  constructor(most: usize) {
    this.entries = new Uint32Array(roomFor(most + CANDIDATES, 4));
    this.ranks = new Uint32Array(roomFor(most, 4));
  }

  fill(pixels: Uint32Array, start: usize, end: usize): void {
    const { byHash, entries } = this, ranks = this.ranks.subarray(0, end - start), NONE = 0xffffffff, HAS_ROOM = 0x80000000;
    requires(byHash.length >= 1 << 18);
    const d = V.simd128();
    this.start = start;
    byHash.fill(0);
    ranks.fill(NONE);
    eachHash(pixels.subarray(start), ranks.length, (at, hash, next) => {
      if (at >= ranks.length) return;
      ranks[at] = (Math.imul(next, 0x9e3779b1) & TAG) | hash;
      byHash[hash]++;
    });
    let used: u32 = 0;
    for (let at = 0; at < ranks.length; at++) {
      const key = ranks[at];
      if (at + AHEAD < ranks.length) V.prefetchU32s(d, entries, (byHash[ranks[at + AHEAD] & 262143] & ~HAS_ROOM) >>> 6);
      if (key === NONE) {
        ranks[at] = 0;
        continue;
      }
      const last = byHash[key & 262143], isFirst = last < HAS_ROOM;
      used = (used + either(isFirst, last, 0)) >>> 0;
      const rank = either(isFirst, (HAS_ROOM | (used << 6)) >>> 0, (last - 64 + ((last & MANY) !== MANY ? 1 : 0)) >>> 0);
      byHash[key & 262143] = rank;
      ranks[at] = rank & ~HAS_ROOM;
      entries[((rank & ~HAS_ROOM) >>> 6) - 1] = (key & TAG) | at;
    }
  }

  /** For a target that is not within `LONG_ENOUGH` of the end of the image */
  improve<W extends Width>(d: Cpu<W>, pixels: Uint32Array, at: usize, target: Uint32Array, tries: u8, earliest: usize, found: u32): u32 {
    "use inline";
    const { entries, ranks, start } = this, rank = ranks[at - start], count = Math.min(tries, rank & MANY);
    if (at - start >= AHEAD) V.prefetchU32s(d, entries, ranks[at - start - AHEAD] >>> 6);
    if (count === 0) return found;
    const candidates = entries.subarray(rank >>> 6, (rank >>> 6) + CANDIDATES), own = V.splat32(d, entries[(rank >>> 6) - 1]);
    const isRun = target[0] === target[1] && target[1] === target[2], hashed = isRun ? 1 + commonLength(target, target.subarray(1)) : 2;
    let distance = found >>> 12, length: usize = found & LONGEST;
    // Only what has the same tag can match more than the hash covers.
    if (length >= hashed || hashed < LONG_ENOUGH) {
      let same = 0n, bestFrom: u32 = at >>> 0, best: u32 = Math.max(length, hashed) >>> 0;
      for (let group = 0; group < count; group += 16)
        for (let i = 0; i < 16; i += d.bytes >> 2) {
          const isSame = V.eq(V.shr(V.xor(V.load(d, candidates, group + i), own), 24), V.splat32(d, 0));
          same |= wrapU64(V.topBits32(isSame) << u64((group + i) & 63));
        }
      const lanes = d.bytes >> 2, head = V.load(d, target, 0);
      for (same &= wrapU64(ALL << u64(count)) ^ ALL; same !== 0n; same &= same - 1n) {
        const from = start + (candidates[ctz64(same) & 63] & ~TAG);
        if (from < earliest) break;
        let reach: u32 = ctz64(V.topBits32(V.eq(V.load(d, pixels, from), head)) ^ ALL);
        if (reach === lanes) {
          if (pixels[from + best] !== pixels[at + best]) continue;
          reach = commonLength(pixels.subarray(from), target) >>> 0;
          if (reach > best && reach >= LONG_ENOUGH) return match(at - from, reach);
        }
        bestFrom = either(reach > best, from >>> 0, bestFrom);
        best = Math.max(best, reach);
      }
      if (bestFrom !== at) return match(at - bestFrom, best);
    }
    for (let i = 0; i < count && length < hashed; i++) {
      const from = start + (candidates[i] & ~TAG);
      if (from < earliest) break;
      const reach = commonLength(pixels.subarray(from), target);
      if (reach <= length) continue;
      [distance, length] = [at - from, reach];
      if (length >= LONG_ENOUGH) break;
    }
    return match(distance, length);
  }
}

class Finder {
  /** From the back, where the links are not needed any more, they make way for the matches. */
  readonly matches: Lasting<Uint32Array>;
  readonly farthest: u32;
  private readonly tries: u8;
  /** How many links have been followed */
  followed: int = 0;

  constructor(
    private readonly pixels: Lasting<Uint32Array>,
    private readonly width: u16,
    quality: Quality,
  ) {
    this.farthest = Math.min((quality === Quality.Palette ? 16 : quality === Quality.Alpha ? 64 : 256) * width, FARTHEST);
    this.tries = 6 + ((quality * quality) >> 7);
    this.matches = linksOf(pixels);
  }

  /** From `last` back to `first` or a little further. Where to go on */
  private find(first: usize, last: int, improve: (at: usize, target: Uint32Array, tries: u8, earliest: usize, found: u32) => u32): int {
    "use inline";
    const { matches, pixels, width } = this;
    let at = last;
    while (at >= first && at >= 1) {
      // The last pixel is never copied.
      const target = pixels.subarray(at, Math.min(at + LONGEST, pixels.length - 1)), pixel = pixels[at];
      let found = at >= width && pixels[at - width] === pixel ? match(width, commonLength(pixels.subarray(at - width), target)) : 0;
      const run = pixels[at - 1] === pixel ? commonLength(pixels.subarray(at - 1), target) : 0;
      if (run > (found & LONGEST)) found = match(1, run);
      const tries = this.tries - (at >= width ? 1 : 0);
      if ((found & LONGEST) < LONGEST) found = improve(at, target, tries, Math.max(at - this.farthest, 0), found);
      // The pixels before may match at the same distance. Once that has been as long as it gets for a while, one as long may be nearer.
      const distance = found >>> 12;
      let length = found & LONGEST;
      const stop = distance === 0 ? at : Math.max(distance === 1 ? 1 : at - 2 * LONGEST + length, distance);
      matches[at] = found;
      for (const d = V.simd128(); at - 4 >= stop; at -= 4, length = Math.min(length + 4, LONGEST)) {
        if (!V.isZero(V.xor(V.load(d, pixels, at - 4), V.load(d, pixels, at - 4 - distance)))) break;
        const lengths = V.min32(V.add(V.splat32(d, length), V.u32x4(4, 3, 2, 1)), V.splat32(d, LONGEST));
        V.store(matches, at - 4, V.or(lengths, V.splat32(d, match(distance, 0))));
      }
      for (; at > stop && pixels[at - 1] === pixels[at - 1 - distance]; at--)
        matches[at - 1] = match(distance, (length = Math.min(length + 1, LONGEST)));
      at--;
    }
    return at;
  }

  byLinks(first: usize, last: int): int {
    "use noinline";
    const { matches, pixels } = this, d = V.simd128();
    let followed = 0;
    const next = this.find(first, last, (at, target, tries, earliest, found) => {
      "use inline";
      if (at >= AHEAD) {
        V.prefetchU32s(d, matches, matches[at - AHEAD]);
        V.prefetchU32s(d, pixels, matches[at - AHEAD]);
      }
      const enough = Math.min(target.length, LONG_ENOUGH);
      let distance = found >>> 12, length: usize = found & LONGEST, following = pixels[at + length], left: int = tries;
      for (let link = matches[at]; link > earliest && left > 0; ) {
        const from = link - 1;
        left--;
        link = matches[from];
        if (pixels[from + length] !== following) continue;
        const reach = commonLength(pixels.subarray(from), target);
        if (reach <= length) continue;
        [distance, length] = [at - from, reach];
        if (length >= enough) break;
        following = pixels[at + length];
      }
      followed += tries - left;
      return match(distance, length);
    });
    this.followed = followed;
    return next;
  }

  byBuckets<W extends Width>(d: Cpu<W>, buckets: Buckets, first: usize, last: int): int {
    "use noinline";
    return this.find(first, last, (at, target, tries, earliest, found) =>
      buckets.improve(d, this.pixels, at, target, tries, earliest, found));
  }
}

export function findMatches(pixels: Lasting<Uint32Array>, width: u16, quality: Quality): Lasting<Uint32Array> {
  const finder = new Finder(pixels, width, quality), farthest = finder.farthest, mostSorted = farthest + Math.max(3 * farthest, 1 << 19);
  let buckets: Buckets | null = null;
  // Following a link tends to miss the cache. Sorting costs about as much as following two for each pixel.
  for (let at: int = pixels.length - 2, saved = 0; at > 0; ) {
    const next = finder.byLinks(Math.max(at - 4 * LONG_ENOUGH, 0), at), start = Math.max(next + 1 - mostSorted, 0);
    saved = Math.max(saved + finder.followed - 2 * (at - next), 0);
    at = next;
    if (at <= 1 << 13 || 8 * saved <= at - start) continue;
    const sorted = (buckets ??= new Buckets(at + 1 - start)), wide = V.simd256(), first = start > 0 ? start + farthest : 0;
    sorted.fill(pixels, start, at + 1);
    at = wide !== null ? finder.byBuckets(wide, sorted, first, at) : finder.byBuckets(V.simd128(), sorted, first, at);
    saved >>= 1;
  }
  return finder.matches;
}

class Near {
  /** The end of the last match */
  reach: int = 0;
  /** Where in the window there is a match of more than `SHORTEST` pixels, unless the image ends first */
  matches: u64 = 0n;
  /** Where one starts, if it is new. From further on, it is no longer than the best one for the pixel before. */
  newMatches: u64 = 0n;

  constructor(
    readonly distance: u32,
    /** Whether what is at this distance is at none of the distances from the pixel before */
    readonly isNew: boolean,
  ) {}
}

function nearDistances(width: u16): Near[] {
  const byCode = new Uint32Array(32);
  for (const neighbor of NEIGHBORS.subarray(0, 32)) {
    const distance = (neighbor >> 4) * width + 8 - (neighbor & 15), code = distance >= 1 ? distanceCode(distance, width) : 0;
    if (code >= 1 && code <= 32) byCode[code - 1] = distance;
  }
  const all: Near[] = [];
  for (const distance of byCode) if (distance !== 0) all.push(new Near(distance, distance === 1 || !byCode.includes(distance - 1)));
  return all;
}

/** Replaces the matches by ones whose distance is cheap to store. For pixels that differ in nothing but green */
export function keepNear(matches: Uint32Array, pixels: Uint32Array, width: u16): void {
  const all = nearDistances(width), greens = newBytes(pixels.length + 2 * WINDOW), d = V.simd128();
  for (let i = 0; i < pixels.length; i++) greens[WINDOW + i] = pixels[i] >>> 8;
  // The window has a bit for each pixel from the one before `first` on.
  let first = 0, end = 0, anyMatches = 0n, anyNew = 0n, previous: u32 = 0;
  const moveWindow = (at: int): void => {
    const start = WINDOW + at - 1;
    [first, end, anyMatches, anyNew] = [at, at + WINDOW - 1 - SHORTEST, 0n, 0n];
    for (const near of all) {
      if (near.distance > start) continue;
      const missing = Math.max(near.distance + 1 - at, 0);
      let equal = 0n;
      for (const i of [0, 16, 32, 48] as const)
        equal |= wrapU64(V.equalBits(V.load(d, greens, start + i), V.load(d, greens, start + i - near.distance)) << u64(i));
      equal &= missing >= 64 ? 0n : wrapU64(ALL << u64(missing));
      near.matches = equal & (equal >> 1n) & (equal >> 2n) & (equal >> 3n) & (equal >> 4n);
      anyMatches |= near.matches;
      if (near.isNew) anyNew |= near.newMatches = near.matches & (wrapU64(equal << 1n) ^ ALL);
    }
  };
  for (let at = 0; at < matches.length; at++) {
    const found = matches[at];
    if ((found & LONGEST) === LONGEST && (found === previous || all.some(near => near.distance === found >>> 12))) {
      previous = found;
      continue;
    }
    if (at >= end) moveWindow(at);
    const bit = wrapU64(1n << u64((1 + at - first) & 63)), goesOn = (previous & LONGEST) !== 0 && (previous & LONGEST) !== LONGEST;
    let best = goesOn ? (previous - 1) >>> 0 : 0;
    for (let i = 0; i < all.length && ((goesOn ? anyNew : anyMatches) & bit) !== 0n && (best & LONGEST) < LONGEST; i++) {
      const near = all[i], behind = WINDOW + at + (best & LONGEST), start = Math.max(near.reach, at);
      if (((goesOn ? near.newMatches : near.matches) & bit) === 0n || greens[behind] !== greens[behind - near.distance]) continue;
      near.reach = start + commonLength(pixels.subarray(start - near.distance), pixels.subarray(start, at + LONGEST));
      if (near.reach - at > (best & LONGEST)) best = match(near.distance, near.reach - at);
    }
    matches[at] = previous = (best & LONGEST) > SHORTEST ? best : 0;
  }
}
