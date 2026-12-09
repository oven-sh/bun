"use dough";
// Where bytes were last
import {
  add,
  and,
  andNot,
  as16,
  as32,
  as8,
  at128,
  check,
  ctz64,
  either,
  eq,
  gt,
  gtSigned,
  int,
  isInside,
  join,
  lane,
  load,
  load16,
} from "dough";
import {
  load32,
  load64,
  loadBlock,
  minSigned8,
  mul,
  permute32,
  popcount64,
  prefetch,
  requires,
  rotl64,
  shl,
  shr,
  shuffle,
  splat16,
  splat32,
  splat8,
  store,
} from "dough";
import { store16, store32, store64, sub, topBits, topBits32, u32x4, u64, u8x16, withLane, wrapU64, xor } from "dough";
import { all, bitsOfMask, iota, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import {
  ALL_ENTRIES,
  ALL_SLOTS,
  appendSetBits,
  BEHIND,
  CHUNK,
  CLIMBERS,
  COVERED_MIN,
  ENTRIES,
  FIRST,
  LEVELS,
  PADDED,
  PICKED,
  PLACE,
  TEXT,
  RANKS,
} from "./layout.ts";
import { SLOTS, TO_FRONT, VALID, WORK } from "./layout.ts";
import type { Job, List, Origin, Place, Position } from "./layout.ts";
import type { Rung, Rungs } from "./rungs.ts";

/** How far back matches of 3 bytes are worth it */
const SHORTEST_LOG = 18;
const CACHED_LOG = 16;
const PREFETCHED = 24;
export const FIRST_FACTOR = 0x9e3779b1;
export const LAST_FACTOR = 0x85ebca6a;
export const WEAK_BITS = 3;
export const GOLDEN = 0x9e3779b97f4a7c15n;
export const MIXER = 0xc2b2ae3d27d4eb4fn;
/** The last rung may be only for where matches are long. */
export const RARE = 4;
const SPARE = 5;

export function reachOf(r: Job, ladder: Rungs, rung: Rung): u32 {
  return Math.min(r.maxDistance, 1 << (rung.len === 3 ? SHORTEST_LOG : ladder.indexBits - 1));
}

export function isLarge(rung: Rung): boolean {
  return rung.log > CACHED_LOG;
}

function double<S extends Exact<boolean>>(d: D, all: Uint8Array, size: Int<0, 268435456>, shares: S): void {
  requires(all.length >= 2 * size);
  const order = shares ? join(d, u32x4(0, 1, 2, 3), u32x4(0, 1, 2, 3)) : join(d, u32x4(0, 0, 1, 1), u32x4(2, 2, 3, 3));
  for (let at = size - 32; at >= 0; at -= 32) {
    const some = words(d, all, at);
    store(all, 2 * at + 32, permute32(d, some, add(order, splat32(d, 4))));
    store(all, 2 * at, permute32(d, some, order));
  }
}

/** Doubles a table that is filling up. The highest bits of a hash tell the place, so an entry goes to both that may be right. */
export function grow(d: D, ladder: Rungs, rung: Rung, added: int): void {
  const { entries } = ladder,
    { table } = rung;
  rung.used = Math.min(rung.used + added, 1 << 28);
  for (; rung.log < rung.roomLog && ((rung.used >>> 2) * (isLarge(rung) ? ladder.room : 16)) >>> rung.log !== 0; rung.log++) {
    // Four slots share their entries, which takes less room.
    const shares = isLarge(rung) && rung !== ladder.first;
    const size = 4 << rung.log;
    const all = entries.subarray(table, table + 2 * size);
    check(all.length >= 2 * size);
    if (shares) double(d, all, size, true);
    else double(d, all, size, false);
  }
}

/** For each of `count` slots, replaces the entry by how much it is above the one for the same bytes, or else the one that has to go. */
function exchange<S extends Exact<boolean>, H extends Exact<boolean>>(
  d: D,
  w: Uint8Array,
  entries: Uint8Array,
  far: u32,
  count: Place,
  stores: S,
  shares: H,
): void {
  "use noinline";
  check(w.length >= WORK);
  const narrow = at128(d),
    farBits = splat32(narrow, far),
    zero = splat32(narrow, 0);
  w.fill(0, SLOTS + 4 * count, SLOTS + 4 * (count + PREFETCHED));
  for (let at = 0; at < 4 * count; at += 4) {
    prefetch(d, entries, load32(w, SLOTS + at + 4 * PREFETCHED));
    const slot = load32(w, SLOTS + at),
      entry = load32(w, ENTRIES + at);
    check(isInside(slot, entries.length - (shares ? 15 : 3)));
    let old: u32;
    if (shares) {
      const some = as32(load(narrow, entries, slot));
      const found = int(topBits32(eq(and(sub(splat32(narrow, entry), some), farBits), zero)) & 15n);
      const sorted = as32(shuffle(as8(some), load(narrow, w, TO_FRONT + 16 * found)));
      if (stores) store(entries, slot, withLane(sorted, 0, entry));
      old = lane(sorted, 0);
    } else old = load32(entries, slot);
    store32(w, ENTRIES + at, (entry - old) >>> 0);
  }
}

function wordsAt(d: D, bytes: Uint8Array, at: int): u32x8 {
  "use inline";
  check(isInside(at, bytes.length - 15));
  const order = join(d, u8x16(0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 3, 4, 5, 6), u8x16(4, 5, 6, 7, 5, 6, 7, 8, 6, 7, 8, 9, 7, 8, 9, 10));
  return as32(shuffle(loadBlock(d, bytes, at), order));
}

const enum Access {
  Reads,
  Stores,
  StoresFar,
}

function indexEach<S extends Exact<boolean>, A extends Exact<Access>>(
  d: D,
  r: Job,
  ladder: Rungs,
  rung: Rung,
  reach: u32,
  from: Position,
  count: Place,
  found: List,
  valid: List,
  isShort: S,
  access: A,
): void {
  "use noinline";
  const READ = 24,
    AHEAD = 24,
    { w, prefix } = r,
    { entries } = ladder,
    { len } = rung;
  check(w.length >= WORK);
  const shift = (32 - rung.log) & 31,
    factor = all(d, FIRST_FACTOR << (isShort ? 32 - 8 * len : 0)),
    weak = len === 3 ? 8 : WEAK_BITS,
    indexBits = len === 3 ? SHORTEST_LOG + 1 : ladder.indexBits,
    last = Math.max(len - 4, 0),
    table = all(d, rung.table),
    most = all(d, reach),
    room = entries.length - 3;
  let indices = iota(d, ladder.index + from);
  const hash = (i: Int<0, 4200>, bytes: Uint8Array, at: int): void => {
    "use inline";
    let hashes = mul(wordsAt(d, bytes, at), factor);
    if (!isShort) hashes = add(hashes, mul(wordsAt(d, bytes, at + last), all(d, LAST_FACTOR)));
    store(w, ALL_SLOTS + 4 * i, add(shl(shr(hashes, shift), 2), table));
    store(w, ALL_ENTRIES + 4 * i, add(shl(shr(hashes, weak), indexBits), indices));
    indices = add(indices, all(d, 8));
  };
  const swap = (at: Int<0, 16800>): u32 => {
    "use inline";
    if (access !== Access.Stores) prefetch(d, entries, load32(w, ALL_SLOTS + at + 64));
    const slot = load32(w, ALL_SLOTS + at);
    check(isInside(slot, room));
    const old = load32(entries, slot);
    if (access !== Access.Reads) store32(entries, slot, load32(w, ALL_ENTRIES + at));
    return old;
  };
  const list = (i: Place, old: u32x8): void => {
    "use inline";
    const distances = sub(words(d, w, ALL_ENTRIES + 4 * i), old);
    store(w, found + 4 * i, distances);
    w[valid + (i >> 3)] = bitsOfMask(gt(most, sub(distances, all(d, 1))));
  };
  const swapEight = (i: Place): void => {
    "use inline";
    const at = 4 * i;
    const low = u32x4(swap(at), swap(at + 4), swap(at + 8), swap(at + 12));
    list(i, join(d, low, u32x4(swap(at + 16), swap(at + 20), swap(at + 24), swap(at + 28))));
  };
  const safe = Math.max(prefix.length - READ - from, 0);
  if (safe < count + AHEAD + 8) {
    w.fill(0, PADDED, PADDED + 128);
    w.set(prefix.subarray(from + safe), PADDED);
  }
  const hashAnywhere = (i: Int<0, 4200>): void => (i < safe ? hash(i, prefix, from + i) : hash(i, w, PADDED + i - safe));
  for (const i of [0, 8, 16] as const) hashAnywhere(i);
  let i: Place = 0;
  for (const end = Math.min(safe - AHEAD, count - 7); i < end; i = (i + 8) & PLACE) {
    hash(i + AHEAD, prefix, from + i + AHEAD);
    swapEight(i);
  }
  for (; i + 8 <= count; i = (i + 8) & PLACE) {
    hashAnywhere(i + AHEAD);
    swapEight(i);
  }
  store(w, found + 4 * i, words(d, w, ALL_ENTRIES + 4 * i));
  for (let at = 4 * i; at < 4 * count; at += 4) store32(w, found + at, swap(at));
  list(i, words(d, w, found + 4 * i));
}

function indexBy<A extends Exact<Access>>(
  d: D,
  r: Job,
  ladder: Rungs,
  rung: Rung,
  reach: u32,
  from: Position,
  count: Place,
  found: List,
  valid: List,
  access: A,
): void {
  if (rung.len <= 4) indexEach(d, r, ladder, rung, reach, from, count, found, valid, true, access);
  else indexEach(d, r, ladder, rung, reach, from, count, found, valid, false, access);
}

/** For all positions, looks up how far back the same bytes were last, and if that is plausible. About how many are */
export function indexAll(
  d: D,
  r: Job,
  ladder: Rungs,
  rung: Rung,
  stores: boolean,
  reach: u32,
  from: Position,
  to: Position,
  found: List,
  valid: List,
): Place {
  const w = r.w,
    count = (Math.max(from, Math.min(to, r.end + 1 - rung.len)) - from) & PLACE;
  check(w.length >= WORK);
  if (!stores) indexBy(d, r, ladder, rung, reach, from, count, found, valid, Access.Reads);
  else if (isLarge(rung)) indexBy(d, r, ladder, rung, reach, from, count, found, valid, Access.StoresFar);
  else indexBy(d, r, ladder, rung, reach, from, count, found, valid, Access.Stores);
  w.fill(0, found + 4 * count, found + 4 * (to + 8 - from));
  store64(w, valid + (count >> 3) + 1, 0n);
  let hits = 0;
  for (let i = 0; i + 64 <= count; i += 64) hits += popcount64(load64(w, valid + (i >> 3)));
  if (stores) grow(d, ladder, rung, count - hits);
  return hits & PLACE;
}

/** Marks a third, a fifth and a ninth of the positions by what follows them. */
export function mark(d: D, r: Job, from: Position, to: Position): void {
  "use noinline";
  const { w, prefix } = r,
    count = (to - from) & PLACE;
  check(w.length >= WORK);
  const rank = (i: Place, bytes: Uint8Array, at: int): void => {
    "use inline";
    check(isInside(at, bytes.length - 32));
    const first = load(d, bytes, at);
    const mixed = add(add(add(first, first), first), load(d, bytes, at + 1));
    store(w, RANKS + i, xor(mixed, as8(shl(as16(and(mixed, splat8(d, 15))), 4))));
  };
  store(w, RANKS + count + 8, splat8(d, 0));
  for (let i: Place = 0; i < count + 8; i = (i + 32) & PLACE) {
    if (from + i + 33 <= prefix.length) rank(i, prefix, from + i);
    else {
      w.fill(0, PADDED, PADDED + 64);
      w.set(prefix.subarray(from + i), PADDED);
      rank(i, w, PADDED);
    }
  }
  for (let i = 0; i < count; i += 32) {
    const at = RANKS + i;
    const middle = load(d, w, at + 4),
      left = minSigned8(load(d, w, at + 2), load(d, w, at + 3)),
      right = minSigned8(load(d, w, at + 5), load(d, w, at + 6));
    const isLeast = (before: u8x32, after: u8x32): u8x32 => andNot(gtSigned(before, middle), gtSigned(middle, after));
    const farLeft = minSigned8(left, minSigned8(load(d, w, at), load(d, w, at + 1))),
      farRight = minSigned8(right, minSigned8(load(d, w, at + 7), load(d, w, at + 8)));
    const some = add(add(isLeast(load(d, w, at + 3), load(d, w, at + 5)), isLeast(left, right)), isLeast(farLeft, farRight));
    store(w, LEVELS + i, sub(splat8(d, 0), some));
  }
}

const enum Key {
  Short,
  Twice,
  Long,
}

function hashSome<C extends Exact<boolean>, K extends Exact<Key>, E extends Exact<boolean>>(
  d: D,
  r: Job,
  origin: Origin,
  ladder: Rungs,
  rung: Rung,
  count: Place,
  areClimbers: C,
  key: K,
  exchanges: E,
): void {
  "use noinline";
  r.copySpan(origin);
  const w = r.w,
    { table } = rung;
  const entries = ladder.entries.subarray(table);
  check(w.length >= WORK);
  const shift = u64((62 - rung.log) & 63),
    tagMask = (-1 << ladder.indexBits) >>> 0,
    index = (ladder.index + origin) >>> 0,
    further = u64(((64 - rung.log) & 63) | 32),
    shared = isLarge(rung) ? 0xffffff0n : 0xffffffcn,
    last = Math.max(rung.len - 8, 0),
    unused = u64((64 - 8 * rung.len) & 63),
    size = entries.length,
    slots = Math.trunc(size / 4);
  for (let i = 0; i < count; i++) {
    const at = areClimbers ? load16(w, CLIMBERS + 4 * i) & PLACE : load16(w, PICKED + 2 * i);
    let word = load64(w, TEXT + at);
    if (key === Key.Short) word = wrapU64(word << unused);
    else {
      let rest = load64(w, TEXT + at + last);
      if (key === Key.Long) for (let more = 8; more < last; more += 8) rest = wrapU64(rotl64(rest, 11) + load64(w, TEXT + at + more));
      word = wrapU64(word * GOLDEN + rest);
    }
    const hash = wrapU64(word * MIXER);
    const entry = ((int((hash >> 10n) & 0xffffffffn) & tagMask) + index + at) >>> 0;
    if (exchanges) {
      const slot = int((hash >> further) & 0xffffffffn);
      check(slot < slots);
      store32(w, ENTRIES + 4 * i, (entry - load32(entries, slot * 4)) >>> 0);
      store32(entries, slot * 4, entry);
    } else {
      store32(w, SLOTS + 4 * i, (table + int((hash >> shift) & shared)) >>> 0);
      store32(w, ENTRIES + 4 * i, entry);
    }
  }
}

function hashByLen<C extends Exact<boolean>, E extends Exact<boolean>>(
  d: D,
  r: Job,
  origin: Origin,
  ladder: Rungs,
  rung: Rung,
  count: Place,
  areClimbers: C,
  exchanges: E,
): void {
  if (rung.len <= 8) hashSome(d, r, origin, ladder, rung, count, areClimbers, Key.Short, exchanges);
  else if (rung.len <= 16) hashSome(d, r, origin, ladder, rung, count, areClimbers, Key.Twice, exchanges);
  else hashSome(d, r, origin, ladder, rung, count, areClimbers, Key.Long, exchanges);
}

/** Leaves the distances in place of the entries. How many there are */
export function indexSome<C extends Exact<boolean>>(
  d: D,
  r: Job,
  origin: Origin,
  ladder: Rungs,
  rung: Rung,
  stores: boolean,
  areClimbers: C,
  listed: Place,
  to: Position,
): Place {
  const w = r.w,
    end = Math.min(to, Math.max(r.end + 1 - Math.max(rung.len, 8), 0));
  check(w.length >= WORK);
  let count = listed;
  while (count > 0 && origin + (load16(w, areClimbers ? CLIMBERS + 4 * count - 4 : PICKED + 2 * count - 2) & PLACE) >= end) count--;
  if (stores && !isLarge(rung)) return (hashByLen(d, r, origin, ladder, rung, count, areClimbers, true), count);
  hashByLen(d, r, origin, ladder, rung, count, areClimbers, false);
  const far = (-1 << (ladder.indexBits - 1)) >>> 0;
  if (stores) exchange(d, w, ladder.entries, far, count, true, true);
  else if (isLarge(rung)) exchange(d, w, ladder.entries, far, count, false, true);
  else exchange(d, w, ladder.entries, far, count, false, false);
  return count;
}

/** In the first table, and what to put there */
export function firstSlot(r: Job, ladder: Rungs, at: Position): [usize, u32] {
  "use inline";
  const { len, log } = ladder.first,
    prefix = r.prefix;
  const last = len > 4 ? load32(prefix, at + len - 4) : 0;
  const hash = (Math.imul(load32(prefix, at), FIRST_FACTOR << (len === 3 ? 8 : 0)) + Math.imul(last, LAST_FACTOR)) >>> 0;
  const tag = len === 3 ? (hash >>> 8) << (SHORTEST_LOG + 1) : (hash >>> WEAK_BITS) << ladder.indexBits;
  return [4 * (hash >>> (32 - log)), (tag + ladder.index + at) >>> 0];
}

function pickMarked(d: D, w: Uint8Array, spacing: u8, takesAll: boolean, from: Place, to: Place): Place {
  "use noinline";
  check(w.length >= WORK);
  const least = splat8(d, (spacing - 1) & 255),
    eight = splat16(at128(d), 8);
  let picked = 0,
    place = splat16(at128(d), from);
  for (let i = 0; from + i < to; i += 32) {
    const marked = int(topBits(gtSigned(load(d, w, LEVELS + i), least)) & 0xffffffffn);
    const bits = takesAll ? marked : marked & load32(w, VALID + ((from + i) >> 3));
    for (const shift of [0, 8, 16, 24] as const) {
      picked = (picked + appendSetBits(d, w, PICKED + (picked & 8191), (bits >>> shift) & 255, place)) & 8191;
      place = add(place, eight);
    }
  }
  return (picked >> 1) & PLACE;
}

/** Needs no marks. */
function pickRare(d: D, r: Job, origin: Origin, first: Position, to: Position): Place {
  "use noinline";
  const { w, prefix } = r;
  check(w.length >= WORK);
  let picked: Place = 0;
  for (let from = first; from < to && from + 36 <= prefix.length; from += 32) {
    let mixed = load(d, prefix, from);
    for (const offset of [1, 2, 3] as const) mixed = add(mixed, add(add(mixed, mixed), load(d, prefix, from + offset)));
    const bits = topBits(eq(and(mixed, splat8(d, 0x78)), splat8(d, 0x48))) | 0x300000000n;
    store16(w, PICKED + 2 * picked, (from - origin + ctz64(bits)) & 0xffff);
    store16(w, PICKED + 2 * picked + 2, (from - origin + ctz64(bits & (bits - 1n))) & 0xffff);
    picked = (picked + Math.min(popcount64(bits) - 2, 2)) & PLACE;
  }
  return picked;
}

/** Indexes a little of what the last match has covered from `first` to `end`, for when what it copies is out of reach. */
export function cover(d: D, r: Job, first: Position, end: Position): void {
  const { w, ladder } = r;
  check(w.length >= WORK);
  const rungs = ladder.count - (ladder.all[ladder.count - 1].spacing === SPARE ? 1 : 0);
  const isRare = rungs === 1 || ladder.all[rungs - 1].spacing === RARE;
  for (let from = Math.max(first, end - r.recent); from + COVERED_MIN <= end; from += CHUNK) {
    const to = from + Math.min(CHUNK, (end - from - (COVERED_MIN >> 1)) & ~31),
      origin = from - BEHIND;
    if (!isRare) mark(d, r, from, to);
    let count: Place = (isRare ? pickRare(d, r, origin, from, to) : pickMarked(d, w, RARE - 1, true, BEHIND, (to - origin) & PLACE)) >> 2;
    for (let i = 0; i < count; i++) {
      const place = load16(w, PICKED + 8 * i);
      const [slot, entry] = firstSlot(r, ladder, origin + place);
      store16(w, PICKED + 2 * i, place);
      store32(ladder.entries, slot, entry);
    }
    for (let k = 1; k < rungs; k++) {
      const rung = ladder.all[k];
      if (rung.len !== 3 && isRare === (rung.spacing === RARE)) count = indexSome(d, r, origin, ladder, rung, true, false, count, to);
    }
  }
}

/** How many are valid */
function override<N extends Exact<1 | 4 | 8>>(d: D, w: Uint8Array, count: Place, reach: u32, lanes: N): Place {
  "use noinline";
  check(w.length >= WORK);
  let hits = 0;
  for (let i = 0; i < count; i++) {
    const distance = load32(w, ENTRIES + 4 * i);
    const isValid = (distance - 1) >>> 0 < reach;
    const to = FIRST + 4 * either(isValid, load16(w, PICKED + 2 * i), 0);
    if (lanes === 1) store32(w, to, distance);
    else if (lanes === 4) store(w, to, splat32(at128(d), distance));
    else store(w, to, splat32(d, distance));
    hits = (hits + either(isValid, 1, 0)) >>> 0;
  }
  return hits & PLACE;
}

/** What longer bytes find takes precedence. How long the longest are */
export function indexAbove(
  d: D,
  r: Job,
  ladder: Rungs,
  stores: boolean,
  takesAll: boolean,
  from: Position,
  to: Position,
  hasTime: boolean,
): u8 {
  const { w, origin } = r;
  let longest = ladder.first.len;
  for (let k = 1; k < ladder.count; k++) {
    const rung = ladder.all[k];
    if (rung.len === 3 || (rung.spacing === SPARE && !hasTime)) continue;
    longest = Math.max(longest, rung.len);
    let count = rung.spacing === RARE ? pickRare(d, r, origin, from, to) : 0;
    // There may be too few kinds of bytes.
    if (count * 48 < to - from) count = 0;
    if (count === 0) {
      if (ladder.all[1].spacing >= RARE) mark(d, r, from, to);
      const spacing = rung.spacing !== SPARE ? Math.min(rung.spacing, RARE - 1) : ladder.saved === 0 || k === 1 ? 2 : 1;
      count = pickMarked(d, w, spacing, takesAll, (from - origin) & PLACE, (to - origin) & PLACE);
    }
    count = indexSome(d, r, origin, ladder, rung, stores, false, count, to);
    const reach = Math.min(reachOf(r, ladder, rung), to + r.older.length);
    const hits =
      rung.spacing === 0
        ? override(d, w, count, reach, 1)
        : rung.spacing < 2
          ? override(d, w, count, reach, 4)
          : override(d, w, count, reach, 8);
    if (stores) grow(d, ladder, rung, count - hits);
  }
  return longest;
}
