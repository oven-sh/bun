"use dough";
// Tries the last distances
import { add, and, andNot, bitOf, check, ctz64, eq, int, isInside, load32, load64, max32, min32, or, requires, shlEach32 } from "dough";
import { shr, store, store32, store64, sub, u64, wrapU64 } from "dough";
import { ALL, all, bitsOfMask, equal, lowest, matchEnd, ones, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { CHUNK, EQUAL, LAST, OTHER, PATH_DISTANCES, PATH_ENDS, PATH_START, PROMISING, SECONDS, WORK } from "./layout.ts";
import type { Path, Position, Step } from "./layout.ts";
import type { Quick } from "./state.ts";

export function putMatch(w: Uint8Array, path: Path, i: Int<0, 8191>, start: int, end: int, distance: u32): void {
  "use inline";
  requires(w.length >= WORK);
  store32(w, path + 4 * i, start >>> 0);
  store32(w, path + PATH_ENDS + 4 * i, end >>> 0);
  store32(w, path + PATH_DISTANCES + 4 * i, distance);
}

export function copyMatches(d: D, w: Uint8Array, path: Path, from: u16, count: Step, out: Path, to: u16): void {
  "use inline";
  requires(w.length >= WORK);
  let i = 0;
  do {
    for (const part of [0, PATH_ENDS, PATH_DISTANCES] as const) {
      store(w, out + part + 4 * (to + i), words(d, w, path + part + 4 * (from + i)));
    }
    i += 8;
  } while (i < count);
}

function lowBits(count: int): u32 {
  "use inline";
  return int(wrapU64(wrapU64(1n << u64(count & 63)) - 1n) & 0xffffffffn);
}

/** Of bits in a row, at least two or three */
function runsIn(bits: u32, least: Int<2, 3>): u32 {
  "use inline";
  const starts = bits & (bits >>> 1) & (bits >>> (least - 1));
  return (starts | (starts << 1) | (starts << (least - 1))) >>> 0;
}

function matches(d: D, q: Quick, bytes: Uint8Array, at: usize, distance: u32): u32 {
  "use inline";
  const early = Math.min(Math.max(q.origin + distance - at, 0), 32);
  return isInside(distance - 1, at) ? runsIn((equal(d, bytes, at, at - distance) & ~lowBits(early)) >>> 0, 2) : 0;
}

function addRecent(q: Quick, distance: u32): void {
  "use inline";
  q.recentSecond = distance === q.recentLast ? q.recentSecond : q.recentLast;
  q.recentLast = distance;
}

function addRuns(q: Quick, w: Uint8Array, at: usize, first: u32, second: u32, a: u32, b: u32, out: Path, from: Step): Step {
  "use inline";
  requires(w.length >= WORK);
  let count = from;
  for (let left = (first | second) >>> 0; left !== 0;) {
    const start = lowest(left);
    const isFirst = ((first >>> start) & 1) !== 0;
    const after = start + ctz64(u64((isFirst ? first : second) >>> start) ^ ALL);
    addRecent(q, isFirst ? a : b);
    putMatch(w, out, count, at + start, at + after, q.recentLast);
    count = (count + 1) & 4095;
    left = (left & ~lowBits(after)) >>> 0;
  }
  return count;
}

/** Looks for short copies among many literals, as in an array of numbers. Leaves less than `least` bytes before `end`. */
function fillGap(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, end: Position, least: u8, out: Path, from: Step): Step {
  "use noinline";
  requires(w.length >= WORK);
  let at = q.gapAt,
    count = from;
  while (at + least <= end) {
    let a = q.stride,
      b = q.recentLast === q.stride ? q.recentSecond : q.recentLast;
    let first = matches(d, q, bytes, at, a),
      second = matches(d, q, bytes, at, b);
    if (ones(second) > ones(first) + 3) {
      const other = first;
      first = second;
      second = other;
      q.stride = b;
      b = b === a ? b : a;
      a = q.stride;
    }
    const length = Math.min(end - at, 32),
      before = count;
    const inside = ones(first) < 4 ? 0 : lowBits(length);
    count = addRuns(q, w, at, runsIn((first & inside) >>> 0, 2), runsIn((second & ~first & inside) >>> 0, 3), a, b, out, count);
    at += length;
    if (count !== before && load32(w, out + PATH_ENDS + 4 * count - 4) === at) {
      at = matchEnd(d, bytes, at, q.recentLast, end);
      store32(w, out + PATH_ENDS + 4 * count - 4, at);
    } else at--;
  }
  q.gapAt = at;
  return count;
}

/** A bit for each match after the first that `repeat` has to look at even if it leaves those before alone */
function findPromising(d: D, q: Quick, w: Uint8Array, bytes: Uint8Array, path: Path, from: Step, to: Step): void {
  "use noinline";
  requires(w.length >= WORK);
  const ends = path + PATH_ENDS,
    distances = path + PATH_DISTANCES;
  let last = q.recentLast,
    second = q.recentSecond;
  for (let i = from + 1; i < to; i++) {
    const distance = load32(w, distances + 4 * i - 4),
      at = load32(w, ends + 4 * i - 4);
    second = distance === last ? second : last;
    last = distance;
    store32(w, SECONDS + 4 * i, second);
    store32(w, EQUAL + 4 * i, equal(d, bytes, at, at - last));
    store32(w, OTHER + 4 * i, equal(d, bytes, at, at - second));
  }
  const n = (value: int): u32x8 => all(d, value);
  for (const after of [path, ends, distances, SECONDS, EQUAL, OTHER] as const) store(w, after + 4 * to, n(0));
  const isBinary = bitOf(q.isBinary);
  for (let i = from + 1; i < to; i += 8) {
    const at = words(d, w, ends + 4 * i - 4);
    const start = max32(words(d, w, path + 4 * i), at);
    const gap = min32(sub(start, at), n(31));
    const length = sub(words(d, w, ends + 4 * i), start),
      distance = words(d, w, distances + 4 * i);
    const same = words(d, w, EQUAL + 4 * i),
      other = words(d, w, OTHER + 4 * i);
    const first = shlEach32(d, n(1), gap);
    const inside = sub(first, n(1));
    const some = and(same, inside),
      more = and(and(other, inside), n(0 - isBinary));
    // Without both ends
    const needed = sub(sub(shlEach32(d, n(1), min32(sub(add(gap, length), n(1)), n(31))), first), first);
    const otherCovers = andNot(eq(andNot(needed, other), n(0)), eq(distance, words(d, w, SECONDS + 4 * i)));
    const covers = or(eq(andNot(needed, same), n(0)), otherCovers);
    const runs = or(and(and(some, shr(some, 1)), shr(some, 2 - isBinary)), and(and(more, shr(more, 1)), shr(more, 2)));
    const isWorth = or(andNot(covers, eq(distance, words(d, w, distances + 4 * i - 4))), eq(gap, n(31)));
    store64(w, PROMISING + (((i - from) >> 3) & 1023), u64(~bitsOfMask(andNot(eq(runs, n(0)), isWorth)) >>> 0));
  }
}

function dropOutOfReach(q: Quick, reach: int): void {
  "use inline";
  q.recentLast = q.recentLast <= reach ? q.recentLast : 0;
  q.recentSecond = q.recentSecond <= reach ? q.recentSecond : 0;
}

/** Where the result ends in `out`, where it starts at `PATH_START` */
export function repeat(
  d: D,
  q: Quick,
  w: Uint8Array,
  bytes: Uint8Array,
  begin: Position,
  stop: Position,
  path: Path,
  first: Step,
  to: Step,
  out: Path,
): Step {
  "use noinline";
  requires(w.length >= WORK);
  let at = q.covered,
    count: Step = PATH_START,
    tried = to - first,
    used = 0;
  q.recentLast = load32(w, LAST);
  q.recentSecond = load32(w, LAST + 4);
  dropOutOfReach(q, Math.min(q.reach, at - q.origin));
  const fill = (end: Position, least: u8): void => {
    q.gapAt = Math.max(at, Math.min(begin, end + 1) - 32);
    tried += (end - q.gapAt) >> 3;
    used -= count;
    count = fillGap(d, q, w, bytes, end, least, out, count);
    used += count;
    at = q.gapAt;
  };
  q.stride = Math.min(q.stride, q.reach);
  let strides = 0;
  for (let i = 1; i < 16; i += 2) {
    const found = matches(d, q, bytes, begin + (Math.imul(stop - begin, i) >> 4), q.stride);
    strides += ones((found & ~(found << 1)) >>> 0);
  }
  const hasStride = strides >= 24;
  const least = q.isBinary || hasStride ? 2 : 3,
    others = q.isBinary ? -1 : 0;
  if (!hasStride) findPromising(d, q, w, bytes, path, first, to);
  for (let from = first; from < to; from++) {
    let start: Position = Math.max(load32(w, path + 4 * from), at),
      end: Position = load32(w, path + PATH_ENDS + 4 * from),
      distance = load32(w, path + PATH_DISTANCES + 4 * from);
    const within = lowBits(Math.min(end - start, 32));
    if (hasStride && start >= begin && end - start < 10 && ones(((~matches(d, q, bytes, start - 1, q.stride) >>> 1) & within) >>> 0) <= 2) {
      q.recentLast = q.stride;
      q.recentSecond = distance;
      continue;
    }
    if (start >= at + 32) fill(start, 32);
    if (hasStride) {
      addRecent(q, q.stride);
      dropOutOfReach(q, at - q.origin);
    }
    const gap = (start - at) & 31,
      last = q.recentLast,
      second = q.recentSecond;
    const same = equal(d, bytes, at, at - last),
      other = equal(d, bytes, at, at - second),
      inside = (1 << gap) - 1;
    const some = (same & inside) >>> 0,
      more = (other & inside & others) >>> 0;
    // A literal costs less than a new distance.
    const needed = (bitOf(end - start >= 4) & bitOf(distance !== second)) !== 0 ? (within >>> 1) & ~1 : within;
    const covers = bitOf(((~same >>> gap) & needed) === 0),
      otherCovers = bitOf(((~other >>> gap) & needed) === 0) & bitOf(distance !== second);
    const runs = (some & (some >>> 1) & (some >>> (least - 1))) | (more & (more >>> 1) & (more >>> 2));
    if ((((covers | otherCovers) & bitOf(distance !== last)) | runs) !== 0) {
      used++;
      const replace = (by: u32, alike: u32): boolean => {
        const late = (~alike >>> gap) & 1,
          reach = matchEnd(d, bytes, start + 1, by, end);
        if (by === 0 || late + end - reach > bitOf(needed !== within)) return false;
        start = late !== 0 ? start + 1 : start - Math.min(gap, Math.clz32(~((alike << 1) << (31 - gap))));
        end = reach;
        distance = by;
        return true;
      };
      if (distance !== last && end - start < CHUNK && !(covers !== 0 && replace(last, same)) && otherCovers !== 0) replace(second, other);
      const left = lowBits(start - at);
      const ofLast = last !== 0 ? runsIn((some & left) >>> 0, least) : 0;
      count = addRuns(q, w, at, ofLast, second !== 0 ? runsIn((more & left & ~ofLast) >>> 0, 3) : 0, last, second, out, count);
    }
    putMatch(w, out, count, start, end, distance);
    count = (count + 1) & 4095;
    at = end;
    addRecent(q, distance);
    if (hasStride || from + 2 >= to) continue;
    const isAsItWas =
      bitOf(at === load32(w, path + PATH_ENDS + 4 * from)) &
      bitOf(distance === load32(w, path + PATH_DISTANCES + 4 * from)) &
      bitOf(q.recentSecond === load32(w, SECONDS + 4 * from + 4));
    if (isAsItWas === 0) continue;
    const promising = load64(w, PROMISING + (((from - first) >> 3) & 1023)) >> u64((from - first) & 7);
    const skipped = ctz64(promising | wrapU64(1n << u64(Math.min(to - 2 - from, 56) & 63)));
    copyMatches(d, w, path, from + 1, skipped, out, count);
    count = (count + skipped) & 4095;
    from = (from + skipped) & 4095;
    check(from < 4095);
    at = load32(w, path + PATH_ENDS + 4 * from);
    q.recentLast = load32(w, path + PATH_DISTANCES + 4 * from);
    q.recentSecond = load32(w, SECONDS + 4 * from + 4);
  }
  if (stop >= at + 2) fill(stop, 2);
  q.repeatsAfter = used * q.repeatGain + 48 < tried ? 8 : 0;
  return count;
}
