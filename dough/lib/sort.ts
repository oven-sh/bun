import { $bitsOf, $bytesOf, $clz64, $ctz64, $vecAppendCopies, $vecMove, $vecSwap } from "./primitives.ts";
import { and, as64, as8, chooseBits, Cpu, lessBits, loadPart, or, popcount64, sameBits, shrSigned, simd512, splat64 } from "./simd.ts";
import { as32, eq, gtSigned, join, lane, shlEach64, shr, simd256, store, sub, swap64, topBits32, u64x2, xor } from "./simd.ts";

/**
 * The compiler looks at the function that the argument calls. If that changes nothing, and decides by keys which it gets from each of the two in the same way,
 * nobody can tell what it is asked, and there is only one result.
 */
export declare function $orderIs(result: number, what: int): boolean;
/** These are for a call with the same twice. */
declare function $isUnordered(result: number): boolean;
declare function $keyOf(result: number, which: int): number | u64 | boolean | string;

export const enum $Is {
  /** Unless a key is NaN. */
  Order = 1,
  /** As for `a > b ? 1 : -1`, which turns round what is equal. */
  TrueOfTies = 2,
  AboutSuchLists = 4,
  /** The first key is a number, and the element itself. */
  Whole = 8,
  AboutFloats = 16,
  /** More keys decide than can be asked for. The first is no string. */
  HasMore = 32,
  /** These are of the first key. The next bits are of the next three. */
  HasKey = 256,
  Falling = 4096,
}

// What is asked, and in which order, is as in Bun: whether `order(later, earlier) < 0`. Functions that are not consistent depend on that.
const LONG_ENOUGH = 8;
const MADE_RUN = 64;
const STREAK = 7;

/** The first place from `from` on where `holds` does not, given that it does not hold again after that. */
function gallop<T extends Copy>(a: T[], from: int, to: int, isFromBehind: boolean, holds: (x: T) => boolean): int {
  let low = from;
  let high = to;
  for (let leap = 0; low < high; ) {
    const at = leap < 0 ? Math.trunc((low + high) / 2) : isFromBehind ? to - 1 - leap : from + leap;
    const does = holds(a[at]);
    if (does) low = at + 1;
    else high = at;
    if (leap >= 0) leap = does === isFromBehind || 2 * leap + 1 >= to - from ? -1 : 2 * leap + 1;
  }
  return low;
}

/** Where the elements end that are in order from `start` on, once they are turned round. */
function findRun<T extends Copy>(a: T[], start: int, least: int, order: (x: T, y: T) => number): int {
  let end = start + 1;
  if (end < a.length) {
    const falls = order(a[end], a[start]) < 0;
    for (end++; end < a.length && order(a[end], a[end - 1]) < 0 === falls; ) end++;
    if (falls && end - start >= least) for (let i = start, j = end - 1; i < j; i++, j--) $vecSwap(a, i, j);
  }
  return end;
}

/** Puts some elements from `start` on in order. Returns where they end. */
function makeRun<T extends Copy>(a: T[], start: int, order: (x: T, y: T) => number): int {
  "use noinline";
  let end = a.length < LONG_ENOUGH ? start + 1 : findRun(a, start, 0, order);
  for (const wanted = end - start > LONG_ENOUGH ? end : Math.min(start + MADE_RUN, a.length); end < wanted; end++) {
    const x = a[end];
    let low = start;
    let high = end;
    while (low < high) {
      const middle = Math.trunc((low + high) / 2);
      if (order(x, a[middle]) < 0) high = middle;
      else low = middle + 1;
    }
    for (let i = end; i > low; i--) a[i] = a[i - 1];
    a[low] = x;
  }
  while (end < a.length && !(order(a[end], a[end - 1]) < 0)) end++;
  return end;
}

/** It gallops after `streak` from one side, and never if that is negative. Returns how many it takes from now on. */
function merge<T extends Copy>(a: T[], start: int, middle: int, last: int, left: T[], streak: int, order: (x: T, y: T) => number): int {
  "use noinline";
  const first = a[middle], greatest = a[middle - 1];
  let k = streak < 0 ? start : gallop(a, start, middle, false, x => !(order(first, x) < 0));
  if (k === middle) return streak;
  const end = streak < 0 ? last : gallop(a, middle, last, true, x => order(x, greatest) < 0);
  left.length = 0;
  $vecAppendCopies(left, a, k, middle - k);
  let i = 0;
  let j = middle;
  let takes = streak;
  for (let lefts = 0, rights = 0; i < left.length && j < end; ) {
    if (order(a[j], left[i]) < 0) {
      a[k++] = a[j++];
      lefts = 0;
      if (++rights !== takes) continue;
    } else {
      a[k++] = left[i++];
      rights = 0;
      if (++lefts !== takes) continue;
    }
    if (i === left.length || j === end) break;
    takes++;
    do {
      if (takes > 1) takes--;
      const y = a[j];
      lefts = gallop(left, i, left.length, false, x => !(order(y, x) < 0)) - i;
      for (const to = i + lefts; i < to; ) a[k++] = left[i++];
      if (i === left.length) break;
      a[k++] = a[j++];
      if (j === end) break;
      const x = left[i];
      rights = gallop(a, j, end, false, e => order(e, x) < 0) - j;
      $vecMove(a, k, j, rights);
      k += rights;
      j += rights;
      if (j < end) a[k++] = left[i++];
    } while (i < left.length && j < end && (lefts >= STREAK || rights >= STREAK));
    if (i < left.length && j < end) takes++;
    lefts = rights = 0;
  }
  while (i < left.length) a[k++] = left[i++];
  return takes;
}

/** How deep the border between two runs lies in the tree that halves the array again and again. */
function depthOf(start: int, middle: int, end: int, length: int): int {
  return Math.clz32((((start + middle) / length) * 1073741824) ^ (((middle + end) / length) * 1073741824));
}

/** Merges the runs that there are in the order that Munro and Wild call powersort. */
function mergeRuns<T extends Copy>(a: T[], order: (x: T, y: T) => number, nextRun: (a: T[], start: int) => int, gallops: boolean = true): void {
  const n = a.length;
  let streak: int = gallops ? STREAK : -1;
  let start = 0;
  let end = nextRun(a, 0);
  const left: T[] = [];
  const starts: int[] = [];
  const depths: int[] = [];
  while (end < n || starts.length > 0) {
    const next = end < n ? nextRun(a, end) : n;
    const depth = end < n ? depthOf(start, end, next, n) : -1;
    while (depths.length > 0 && depths[depths.length - 1] > depth) {
      const before = starts.pop()!;
      depths.pop();
      streak = merge(a, before, start, end, left, streak, order);
      start = before;
    }
    if (end === n) break;
    starts.push(start);
    depths.push(depth);
    start = end;
    end = next;
  }
}

// ── where it does not show what is asked ──

const FEW = 20;
const ENOUGH_FOR_DIGITS = 200;

function insertEach<T extends Copy>(a: T[], start: u32, end: u32, order: (x: T, y: T) => number): void {
  check(end <= a.length);
  for (let i = start + 1; i < end; i++) {
    const x = a[i];
    let j = i;
    for (; j > start && order(x, a[j - 1]) < 0; j--) a[j] = a[j - 1];
    a[j] = x;
  }
}

function middleOf<T extends Copy>(a: T[], start: int, count: int, order: (x: T, y: T) => number): T {
  const eighth = Math.trunc(count / 8);
  const x = count < 64 ? a[start] : middleOf(a, start, eighth, order);
  const y = count < 64 ? a[start + eighth * 4] : middleOf(a, start + eighth * 4, eighth, order);
  const z = count < 64 ? a[start + eighth * 7] : middleOf(a, start + eighth * 7, eighth, order);
  const isBefore = order(x, y) < 0;
  return isBefore !== order(x, z) < 0 ? x : isBefore !== order(y, z) < 0 ? z : y;
}

/** Puts those first of which it holds. Returns where they end. */
function partition<T extends Copy>(a: T[], start: u32, end: u32, room: T[], holds: (x: T) => boolean): u32 {
  check(end <= a.length && end <= room.length);
  let front = start;
  for (let i = start, back = end - 1; i < end; i++, back--) {
    const x = a[i];
    const goes = holds(x);
    room[goes ? front : back + front - start] = x;
    front += goes ? 1 : 0;
  }
  for (let i = start; i < front; i++) a[i] = room[i];
  for (let i = front, from = end - 1; i < end; i++, from--) a[i] = room[from];
  return front;
}

/** Nothing from `first` on comes before `least`, if there is one. */
function quickSort<T extends Copy>(a: T[], first: u32, end: u32, room: T[], patience: int, hasLeast: boolean, least: T, order: (x: T, y: T) => number): void {
  let start = first, isBounded = hasLeast, bound = least;
  for (let left = patience; end - start > FEW; left--) {
    if (left === 0) {
      const part = a.slice(start, end);
      mergeRuns(part, order, (all, from) => makeRun(all, from, order));
      for (let i = start; i < end; i++) a[i] = part[i - start];
      return;
    }
    const pivot = middleOf(a, start, end - start, order);
    if (isBounded && !(order(bound, pivot) < 0)) {
      start = partition(a, start, end, room, x => !(order(pivot, x) < 0));
      isBounded = false;
      continue;
    }
    const middle = partition(a, start, end, room, x => order(x, pivot) < 0);
    quickSort(a, start, middle, room, left - 1, isBounded, bound, order);
    start = middle;
    isBounded = true;
    bound = pivot;
  }
  insertEach(a, start, end, order);
}

function spread<T extends Copy>(from: T[], to: T[], start: u32, end: u32, places: Uint32Array, digit: (x: T) => Int<0, 2047>): void {
  "use inline";
  check(end <= from.length && places.length >= 2048);
  for (let i = start; i < end; i++) {
    const x = from[i];
    to[places[digit(x)]++] = x;
  }
}

/** A rank is a `u32` or a `u64`. */
function wide<R>(rank: R): u64 {
  "use inline";
  return typeof rank === "bigint" ? rank : u64(rank);
}

function digitOf<R>(rank: R, base: u64, shift: int, mask: Int<0, 2047>): Int<0, 2047> {
  "use inline";
  return typeof rank === "bigint" ? int((wrapU64(rank - base) >> u64(shift & 63)) & 2047n) & mask : ((rank - int(base & 0xffffffffn)) >>> shift) & mask;
}

/** By the bits of the rank from `first` on, the lowest first. `room` has the same as `a`. */
function radixSort<T extends Copy, R extends Copy>(a: T[], start: u32, end: u32, room: T[], first: Int<0, 63>, rank: (x: T) => R): void {
  "use noinline";
  check(start < end && end <= a.length && end <= room.length);
  const some = rank(a[start]);
  let least = some, most = some, differing: u64 = 0n;
  for (let i = start; i < end; i++) {
    const r = rank(a[i]);
    least = r < least ? r : least;
    most = r > most ? r : most;
    differing |= wide(r) ^ wide(some);
  }
  const low = Math.max($ctz64(differing), first) & 63, bits = 64 - $clz64(wrapU64((wide(most) >> u64(low)) - (wide(least) >> u64(low))));
  if (bits === 0) return;
  const passes = end - start < 8192 ? (bits + 7) >> 3 : Math.trunc((bits + 10) / 11), width = Math.trunc((bits + passes - 1) / passes);
  const digits = 1 << width, mask = (digits - 1) & 2047, base = wrapU64((wide(least) >> u64(low)) << u64(low));
  const counts = new Uint32Array((passes + 2) * digits + 2048);
  for (let pass = 0; pass < passes; pass += 3) {
    const one = counts.subarray(pass * digits), two = one.subarray(digits), three = two.subarray(digits), shift = low + pass * width;
    check(one.length >= 2048 && two.length >= 2048 && three.length >= 2048);
    for (let i = start; i < end; i++) {
      const r = rank(a[i]);
      one[digitOf(r, base, shift, mask)]++;
      two[digitOf(r, base, shift + width, mask)]++;
      three[digitOf(r, base, shift + 2 * width, mask)]++;
    }
  }
  const tells = (pass: int): boolean => counts[pass * digits + digitOf(some, base, low + pass * width, mask)] !== end - start;
  let left = 0;
  for (let pass = 0; pass < passes; pass++) if (tells(pass)) left++;
  for (let pass = 0; pass < passes; pass++) {
    if (!tells(pass)) continue;
    const places = counts.subarray(pass * digits), shift = low + pass * width;
    for (let d = 0, at = start; d < digits; d++) {
      const count = places[d];
      places[d] = at;
      at += count;
    }
    if ((left-- & 1) === 0) spread(a, room, start, end, places, x => digitOf(rank(x), base, shift, mask));
    else spread(room, a, start, end, places, x => digitOf(rank(x), base, shift, mask));
  }
}

/** Long runs are left as they are. What is between them goes to `byDigits`, which says whether it has sorted it. */
function sortFreely<T extends Copy>(a: T[], order: (x: T, y: T) => number, byDigits: (a: T[], start: u32, end: u32, room: T[]) => boolean): void {
  const n = a.length;
  if (n <= FEW) return insertEach(a, 0, n, order);
  const long = Math.max(32, Math.trunc(Math.sqrt(n)) | 0);
  let room: T[] = [];
  mergeRuns(a, order, (all, start) => {
    let end = findRun(all, start, long, order);
    if (end - start >= long) return end;
    do end = Math.min(end + long, n);
    while (end < n && findRun(all, end, n + 1, order) - end < long);
    if (room.length === 0) room = all.slice();
    if (end - start < ENOUGH_FOR_DIGITS || !byDigits(all, start, end, room)) quickSort(all, start, end, room, 2 * (32 - Math.clz32(n)), false, all[start], order);
    return end;
  });
}

function rankOf<K>(key: K): u64 {
  "use inline";
  if (typeof key === "bigint") return key;
  if (typeof key === "boolean") return key ? 1n : 0n;
  if (!$sameType(key, 0.5)) return wrapU64(i64(key)) ^ 0x8000000000000000n;
  const bits = $bitsOf(key + 0);
  return bits ^ (wrapU64(wrapI64(bits) >> 63n) | 0x8000000000000000n);
}

/** None is NaN. They are in order already by the bits of the rank below `first`. */
function sortNumbers<T extends Copy>(a: T[], first: Int<0, 63>): void {
  "use noinline";
  sortFreely(a, (x, y) => (x < y ? -1 : 1), (all, start, end, room) => {
    if ($isPartOf<T, u32>()) radixSort(all, start, end, room, first, x => x >>> 0);
    else if ($isPartOf<T, i32>()) radixSort(all, start, end, room, first, x => (x ^ -2147483648) >>> 0);
    else radixSort(all, start, end, room, first, x => rankOf(x));
    return true;
  });
}

class Ranked implements Value {
  constructor(
    readonly rank: u64,
    readonly at: u32,
  ) {}
}

/** Replaces the ranks by the places that they have had, in order. */
function rankedPlaces(ranks: u64[]): void {
  "use noinline";
  let least = ranks[0], most = least, differing: u64 = 0n;
  for (const r of ranks) {
    least = r < least ? r : least;
    most = r > most ? r : most;
    differing |= r ^ ranks[0];
  }
  const low = $ctz64(differing) & 63, ofPlace = 32 - Math.clz32(ranks.length);
  if (64 - $clz64(wrapU64(most - least)) - low + ofPlace <= 64) {
    for (let i = 0; i < ranks.length; i++) ranks[i] = wrapU64((wrapU64(ranks[i] - least) >> u64(low)) << u64(ofPlace)) | u64(i);
    sortNumbers(ranks, ofPlace);
    for (let i = 0; i < ranks.length; i++) ranks[i] &= wrapU64(~wrapU64(0xffffffffffffffffn << u64(ofPlace)));
  } else {
    const ranked = ranks.map((r, i) => new Ranked(r, i));
    sortFreely(ranked, (x, y) => (x.rank < y.rank ? -1 : 1), (all, start, end, room) => (radixSort(all, start, end, room, 0, x => x.rank), true));
    for (let i = 0; i < ranks.length; i++) ranks[i] = u64(ranked[i].at);
  }
}

const MORE = 255n;

/** Seven units from `from` on, or three if they are wide, and in the lowest byte how many there are. */
function rankOfText(s: string, from: int, isWide: boolean): u64 {
  const count = s.length - from;
  if (!isWide && s instanceof Str8 && s.length >= 8) {
    const bytes = $bytesOf(s.chars);
    if (count > 7) return swap64(load64(bytes, from)) | MORE;
    return count === 0 ? 0n : wrapU64(swap64(load64(bytes, s.length - 8)) << u64((64 - count * 8) & 63)) | u64(count);
  }
  const most = isWide ? 3 : 7;
  let rank: u64 = 0n;
  for (let i = 0; i < most; i++) rank = wrapU64(rank << (isWide ? 16n : 8n)) | u64(i < count ? s.charCodeAt(from + i) : 0);
  return wrapU64(rank << 8n) | (count > most ? MORE : u64(count));
}

/** How far those from `start` to `end` are the same, which they are up to `from`. */
function sharedBy(texts: string[], ranked: Ranked[], start: int, end: int, from: int): int {
  const first = texts[ranked[start].at];
  let shared: int = first.length;
  for (let i = start + 1; i < end && shared > from; i++) {
    const s = texts[ranked[i].at], most = Math.min(shared, s.length);
    let k = from;
    if (s instanceof Str8 && first instanceof Str8) while (k + 8 <= most && load64($bytesOf(s.chars), k) === load64($bytesOf(first.chars), k)) k += 8;
    while (k < most && s.charCodeAt(k) === first.charCodeAt(k)) k++;
    shared = k;
  }
  return shared;
}

/** The places that they have, in order. What begins alike is looked at again, further on. */
function placesOfTexts(texts: string[]): u64[] {
  "use noinline";
  const ranked = texts.map((_, i) => new Ranked(0n, i)), room = ranked.slice(), isWide = texts.some(s => !($baseOf(s) instanceof Str8));
  const order = (x: Ranked, y: Ranked): number => (x.rank < y.rank ? -1 : 1);
  for (const todo: int[] = [0, texts.length, 0]; todo.length > 0; ) {
    const known = todo.pop()!, end = todo.pop()!, start = todo.pop()!, from = sharedBy(texts, ranked, start, end, known);
    for (let i = start; i < end; i++) room[i] = ranked[i] = new Ranked(rankOfText(texts[ranked[i].at], from, isWide), ranked[i].at);
    if (end - start >= ENOUGH_FOR_DIGITS) radixSort(ranked, start, end, room, 0, x => x.rank);
    else quickSort(ranked, start, end, room, 16, false, ranked[start], order);
    for (let i = start, alike = start; i < end; alike = ++i) {
      while (i + 1 < end && ranked[i + 1].rank === ranked[alike].rank) i++;
      if (i > alike && (ranked[i].rank & MORE) === MORE) todo.push(alike, i + 1, from + (isWide ? 3 : 7));
    }
  }
  return ranked.map(r => u64(r.at));
}

function sortByKey<T extends Copy, K extends Copy>(a: T[], key: (x: T) => K, falls: boolean): void {
  "use inline";
  const isText = $isPartOf<K, string>();
  if (isText && falls) a.reverse();
  const places = isText ? placesOfTexts(a.map<string>(key)) : a.map(x => rankOf(key(x)) ^ (falls ? 0xffffffffffffffffn : 0n)), before = a.slice();
  if (!isText) rankedPlaces(places);
  for (let i = 0; i < a.length; i++) a[i] = before[int(places[i] & 0xffffffffn)];
  if (isText && falls) a.reverse();
}

/** Makes room below the ranks for what decides next. False if there is none. */
function refine(ranks: u64[], next: u64[]): boolean {
  "use noinline";
  check(ranks.length === next.length);
  let low = ranks[0], high = low, least = next[0], most = least;
  for (let i = 0; i < ranks.length; i++) {
    low = ranks[i] < low ? ranks[i] : low;
    high = ranks[i] > high ? ranks[i] : high;
    least = next[i] < least ? next[i] : least;
    most = next[i] > most ? next[i] : most;
  }
  const bits = 64 - $clz64(wrapU64(most - least));
  if (bits + 64 - $clz64(wrapU64(high - low)) > 63) return false;
  for (let i = 0; i < ranks.length; i++) ranks[i] = wrapU64(wrapU64(ranks[i] - low) << u64(bits)) | wrapU64(next[i] - least);
  return true;
}

function refineBy<T extends Copy, K extends Copy>(ranks: u64[], a: T[], key: (x: T) => K, falls: boolean): boolean {
  "use inline";
  return !$isPartOf<K, string>() && refine(ranks, a.map(x => rankOf(key(x)) ^ (falls ? 0xffffffffffffffffn : 0n)));
}

/** By as many keys at once as fit in a word. `order` does the rest. */
function sortByFirstKeys<T extends Copy>(a: T[], order: (x: T, y: T) => number, strictly: (x: T, y: T) => number): void {
  "use inline";
  const some = a[0], ranks = a.map<u64>(() => 0n), before = a.slice();
  let fits = refineBy(ranks, a, x => $keyOf(order(x, x), 0), $orderIs(order(some, some), $Is.Falling));
  if ($orderIs(order(some, some), $Is.HasKey << 1)) fits &&= refineBy(ranks, a, x => $keyOf(order(x, x), 1), $orderIs(order(some, some), $Is.Falling << 1));
  if ($orderIs(order(some, some), $Is.HasKey << 2)) fits &&= refineBy(ranks, a, x => $keyOf(order(x, x), 2), $orderIs(order(some, some), $Is.Falling << 2));
  if ($orderIs(order(some, some), $Is.HasKey << 3)) fits &&= refineBy(ranks, a, x => $keyOf(order(x, x), 3), $orderIs(order(some, some), $Is.Falling << 3));
  const places = ranks.slice();
  rankedPlaces(places);
  for (let i = 0; i < a.length; i++) a[i] = before[int(places[i] & 0xffffffffn)];
  for (let start = 0, end = 1; start < a.length; start = end++) {
    while (end < a.length && ranks[int(places[end] & 0xffffffffn)] === ranks[int(places[start] & 0xffffffffn)]) end++;
    if (end - start > 1) quickSort(a, start, end, before, 2 * (32 - Math.clz32(end - start)), false, a[start], strictly);
  }
}

export function $sort<T extends Copy>(a: T[], order: (x: T, y: T) => number): void {
  "use noinline";
  if (a.length < 2) return;
  const some = a[0];
  const isSeen = !$orderIs(order(some, some), $Is.Order);
  if (isSeen || ($orderIs(order(some, some), $Is.AboutFloats) && a.some(x => $isUnordered(order(x, x))))) return mergeRuns(a, order, (all, start) => makeRun(all, start, order));
  const falls = $orderIs(order(some, some), $Is.Falling), turns = $orderIs(order(some, some), $Is.TrueOfTies);
  if ($orderIs(order(some, some), $Is.Whole)) {
    if (falls !== turns && $sameType(some, 0.5)) a.reverse();
    sortNumbers(a, 0);
    if (falls) a.reverse();
    return;
  }
  if (turns) a.reverse();
  const strictly = (x: T, y: T): number => (!turns ? order(x, y) : order(y, x) < 0 ? 0 : -1);
  if (!$orderIs(order(some, some), $Is.HasKey)) return sortFreely(a, strictly, () => false);
  if (a.length <= FEW) return insertEach(a, 0, a.length, strictly);
  if (findRun(a, 0, a.length, strictly) === a.length) return;
  if ($orderIs(order(some, some), $Is.HasMore)) return sortByFirstKeys(a, order, strictly);
  if ($orderIs(order(some, some), $Is.HasKey << 3)) sortByKey(a, x => $keyOf(order(x, x), 3), $orderIs(order(some, some), $Is.Falling << 3));
  if ($orderIs(order(some, some), $Is.HasKey << 2)) sortByKey(a, x => $keyOf(order(x, x), 2), $orderIs(order(some, some), $Is.Falling << 2));
  if ($orderIs(order(some, some), $Is.HasKey << 1)) sortByKey(a, x => $keyOf(order(x, x), 1), $orderIs(order(some, some), $Is.Falling << 1));
  sortByKey(a, x => $keyOf(order(x, x), 0), falls);
}

/** As Bun sorts typed arrays */
export function sortStepByStep<T extends Copy>(a: T[], order: (x: T, y: T) => number): void {
  if (a.length > 1) mergeRuns(a, order, (all, start) => makeRun(all, start, order), false);
}

const INFINITE = 0x7ff0000000000000n;
const ALL = 0xffffffffffffffffn;

function maskedRanks(d: Cpu<512>, keys: Uint8Array, count: Int<1, 8>): u64 {
  check(keys.length >= 64);
  const bits = as64(loadPart(d, keys, 0, count * 8));
  if (sameBits(d, and(bits, splat64(d, INFINITE)), splat64(d, INFINITE)) !== 0n) return ALL;
  const turned = xor(bits, or(shrSigned(bits, 63), splat64(d, 0x8000000000000000n)));
  const ordered = chooseBits(d, 255n >> u64(8 - count), turned, splat64(d, ALL));
  store(keys, 0, as8(ordered));
  let ranks: u64 = 0n;
  for (let i = count - 1, earlier: u64 = 127n >> u64(8 - count); i >= 0; i--, earlier >>= 1n) {
    const key = splat64(d, load64(keys, i * 8));
    ranks = wrapU64(ranks << 4n) | u64(popcount64(lessBits(d, ordered, key) | (sameBits(d, ordered, key) & earlier)));
  }
  return ranks;
}

/** The keys have just been stored one by one, and a load of several would have to wait. */
function countedRanks(w: Cpu<256>, keys: Uint8Array, count: Int<1, 8>): u64 {
  check(keys.length >= 64);
  const four = (a: u64, b: u64, c: u64, d: u64): U64<256> => join(w, u64x2(a, b), u64x2(c, d));
  const none = splat64(w, 0n), one = splat64(w, 1n), infinite = splat64(w, INFINITE);
  const low = four(load64(keys, 0), load64(keys, 8), load64(keys, 16), load64(keys, 24));
  const high = four(load64(keys, 32), load64(keys, 40), load64(keys, 48), load64(keys, 56));
  const odd = topBits32(as32(eq(and(low, infinite), infinite))) | (topBits32(as32(eq(and(high, infinite), infinite))) << 8n);
  if ((odd & (0xffffn >> u64(16 - 2 * count))) !== 0n) return ALL;
  const ordered = (bits: U64<256>): U64<256> => xor(bits, shr(gtSigned(none, bits), 1));
  const a = ordered(low), b = ordered(high);
  let ofA = none, ofB = none, afterA = four(0n, 1n, 2n, 3n), afterB = four(4n, 5n, 6n, 7n);
  for (let i = 0; i < count; i++) {
    const key = ordered(splat64(w, load64(keys, i * 8)));
    ofA = sub(ofA, gtSigned(sub(a, gtSigned(afterA, none)), key));
    ofB = sub(ofB, gtSigned(sub(b, gtSigned(afterB, none)), key));
    afterA = sub(afterA, one);
    afterB = sub(afterB, one);
  }
  const all = or(shlEach64(w, ofA, four(0n, 4n, 8n, 12n)), shlEach64(w, ofB, four(16n, 20n, 24n, 28n)));
  return (lane(all, 0) | lane(all, 1) | lane(all, 2) | lane(all, 3)) & (0xffffffffn >> u64(32 - 4 * count));
}

function plainRanks(keys: Uint8Array, count: Int<1, 16>): u64 {
  "use noinline";
  check(keys.length >= 128);
  let ranks: u64 = 0n;
  for (let i = 0; i < count; i++) {
    if ((load64(keys, i * 8) & INFINITE) === INFINITE) return ALL;
    const key = floatOf(load64(keys, i * 8));
    let before: u64 = 0n;
    for (let k = 0, one: u64 = 1n; k < i; k++, one = wrapU64(one << 4n)) {
      const isBefore = u64(Number(floatOf(load64(keys, k * 8)) <= key));
      before = wrapU64(before + isBefore);
      ranks = wrapU64(ranks + (one & wrapU64(isBefore - 1n)));
    }
    ranks = wrapU64(ranks + wrapU64(before << u64(i * 4)));
  }
  return ranks;
}

/** Four bits for each of the doubles, which are not -0 and get lost: its place in their order. All are set if one is not finite. */
export function ranksOf(keys: Uint8Array, count: Int<1, 16>): u64 {
  "use inline";
  const d = simd512(), w = simd256();
  if (d !== null && count <= 8) return maskedRanks(d, keys, count);
  return w !== null && count <= 8 ? countedRanks(w, keys, count) : plainRanks(keys, count);
}

export function $textToOrder<T>(x: T): string {
  if (!$isCopy<T>()) $refuse("Say how to compare these");
  return $str(x);
}
