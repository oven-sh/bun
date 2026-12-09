"use dough";
"use on demand";
// From match to match, where they are long, where their distances repeat, or where there are hardly any
import {
  add,
  and,
  bitOf,
  check,
  ctz64,
  equalBits,
  isInside,
  load,
  load16,
  load32,
  popcount64,
  requires,
  splat8,
  store16,
  store32,
  u64,
  wrapU64,
} from "dough";
import type { Cpu } from "dough";
import { differing, endOfMatch, startOfMatch } from "./comparing.ts";
import { ODD, SLOTS, TAG } from "./finder.ts";
import type { Finder } from "./finder.ts";
import { SPANS, TAKEN_FARS, TAKEN_SPANS, WORK } from "./work.ts";

const MOST_TAKEN = 4000;
/** After so many literals in a row, there are better ways to look. */
const PATIENCE = 128;
const ALL = 0xffffffffffffffffn;
const PROBED_BITS = 10;
const probed: Inline<Uint32Array, 1024> = new Uint32Array(1024);
let found: u32 = 0;

function hashAt(bytes: Uint8Array, at: usize, length: Int<3, 16>): u32 {
  "use inline";
  requires(at + 16 <= bytes.length);
  const head = length < 4 ? load32(bytes, at) << 8 : load32(bytes, at);
  const gram = (Math.imul(length < 4 ? head : load32(bytes, at + length - 4), ODD) + head) | 0;
  return Math.imul(length > 8 ? (Math.imul(gram, ODD) + load32(bytes, at + 4)) | 0 : gram, ODD) >>> 0;
}

/** The short distance at which many bytes repeat, or 0 */
export function periodAt<W extends Width>(d: Cpu<W>, bytes: Uint8Array, from: usize, to: usize): u32 {
  const step = (to - from) >> 2;
  let best = 0;
  let least = 140;
  if (from < 16 || step < 64 || to > bytes.length) return 0;
  for (const period of [8, 4, 3, 2, 1] as const) {
    let other = 0;
    for (let at = from; at + 64 <= to; at += step) other += popcount64(differing(d, bytes, at, at - period));
    if (other <= least) best = period;
    least = Math.min(least, other);
  }
  return best;
}

/** What the positions have in common that are looked up if they are few, such as this one */
export function signAt(bytes: Uint8Array, at: usize): u8 {
  return at + 4 > bytes.length ? 0 : (bytes[at] + 2 * bytes[at + 1] + 4 * bytes[at + 2] + bytes[at + 3]) & 255;
}

/** About how many of the bytes are in strings of `length` that have been there among them before */
export function probe(bytes: Uint8Array, from: usize, to: usize, length: Int<3, 16>): int {
  let covered = 0;
  let upTo = 0;
  probed.fill(0);
  for (let at = from; at < to && at + 16 <= bytes.length; at++) {
    const hash = hashAt(bytes, at, length);
    const slot = hash >>> (32 - PROBED_BITS);
    const isThere = probed[slot] === hash && hash !== 0;
    probed[slot] = hash;
    covered += isThere ? at + length - Math.max(upTo, at) : 0;
    upTo = isThere ? at + length : upTo;
  }
  return covered;
}

/** How far back it has been seen, or 0 */
function exchange(
  f: Finder,
  bytes: Uint8Array,
  tables: Uint32Array,
  at: usize,
  length: Int<3, 16>,
  table: Int<0, 131072>,
  oldest: usize,
): u32 {
  "use inline";
  check(isInside(at, bytes.length - 79) && table + SLOTS <= tables.length);
  const hash = hashAt(bytes, at, length);
  const slot = table + ((hash >>> ((32 - f.bits) & 31)) & (SLOTS - 1));
  const entry = ((((hash << f.bits) & TAG) >>> 0) + f.stamp + at) >>> 0;
  const far = (entry - tables[slot]) >>> 0;
  tables[slot] = entry;
  return far <= f.window && far <= at - oldest ? far : 0;
}

/** Looks up few positions. It says where the first is that has been seen before, or `last`, and `found` how far back. */
function skim<W extends Width>(d: Cpu<W>, f: Finder, bytes: Uint8Array, work: Uint8Array, oldest: usize, from: usize, last: usize): usize {
  "use noinline";
  requires(work.length >= WORK);
  const sign = splat8(d, f.sign & f.rarity),
    mask = splat8(d, f.rarity);
  const length = Math.min(Math.max(f.lengths[0], 3), 16);
  const tables = f.tables.subarray(0);
  for (let first = from; first < last; first += 1024) {
    let count = 0;
    for (let at = 0; at < 1024 && first + at < last && first + at + 80 <= bytes.length; at += d.bytes) {
      const byte = (i: Int<0, 3>): U8<W> => load(d, bytes, first + at + i);
      const inner = add(byte(1), add(byte(2), byte(2)));
      let picked = equalBits(and(add(add(byte(0), byte(3)), add(inner, inner)), mask), sign);
      for (const turn of [0, 1, 2] as const) {
        if (16 * turn >= d.bytes) break;
        store16(work, SPANS + 2 * (count & 255), at + ctz64(picked));
        count += bitOf(picked !== 0n);
        picked &= wrapU64(picked - 1n);
      }
    }
    for (let i = 0; i < count; i++) {
      const at = first + load16(work, SPANS + 2 * (i & 255));
      if (at >= last) break;
      found = exchange(f, bytes, tables, at, length, 0, oldest);
      if (found !== 0 && endOfMatch(d, bytes, at, at + 6, found) === at + 6) return at;
    }
  }
  return last;
}

/** Like `Finder.find`. It stops where it gets nowhere, or when there are about `room` literals. */
export function walk<W extends Width>(
  d: Cpu<W>,
  f: Finder,
  bytes: Uint8Array,
  work: Uint8Array,
  oldest: usize,
  from: usize,
  last: usize,
  limit: usize,
  room: int,
): Int<0, 8191> {
  "use noinline";
  const { base, isThin, hurries } = f;
  const tables = f.tables.subarray(0);
  const long = Math.min(Math.max(f.lengths[0], 3), 16),
    short = Math.min(Math.max(f.lengths[f.used - 1], 3), 16);
  const shorts = (f.used - 1) * SLOTS;
  const inside = bytes.length - 79;
  check(work.length >= WORK);
  const note = (at: usize): void => {
    "use inline";
    exchange(f, bytes, tables, at, long, 0, oldest);
    if (shorts > 0) exchange(f, bytes, tables, at, short, shorts, oldest);
  };
  const sameAt = (at: usize, far: u32): u64 => {
    "use inline";
    return isInside(far - 1, at - oldest) && isInside(at, inside) && isInside(at - far, inside)
      ? differing(d, bytes, at, at - far) ^ ALL
      : 0n;
  };
  const fourth = f.repeatsFrom > 3 ? 3n : 0n;
  const runs = (same: u64): u64 => same & (same >> 1n) & (same >> 2n) & (same >> fourth);
  let { recent, second } = f;
  let taken = 0;
  let anchor = from;
  let at = from;
  let left = room;
  let hits = 0;
  while (at < last && taken < MOST_TAKEN && left > at - anchor) {
    const byRecent = sameAt(at, recent),
      bySecond = sameAt(at, second);
    let starts = runs(byRecent);
    const isBetter = ctz64(bySecond ^ ALL) > ctz64((byRecent ^ ALL) & wrapU64(ALL << u64(ctz64(starts) & 63))) + 8;
    if (isBetter) starts = 0n;
    if (hurries && (starts & 31n) !== 0n && at + 64 <= last && at === anchor) {
      // All that the same distance yields with few literals in between
      let ends = byRecent ^ ALL;
      let done = 0;
      while (taken < MOST_TAKEN) {
        const start = ctz64(starts);
        const end = ctz64(ends & wrapU64(ALL << u64(start & 63)));
        if (start > Math.min(done + 4, 61) || end === 64) break;
        store32(work, TAKEN_SPANS + 4 * taken, (((at - base + start) << 16) | (at - base + end)) >>> 0);
        store32(work, TAKEN_FARS + 4 * taken++, recent);
        left -= start - done + 2;
        done = end;
        starts &= wrapU64(ALL << u64(end));
      }
      at = anchor = at + done;
      if (done > 0) {
        const other = exchange(f, bytes, tables, at, long, 0, oldest);
        if (other !== 0) second = other;
        continue;
      }
      starts = runs(byRecent);
    }
    const isSecond = ctz64(runs(bySecond)) < ctz64(starts);
    const gap = Math.min(ctz64(runs(bySecond)), ctz64(starts));
    let start = at + gap;
    let far = isSecond ? second : recent;
    let end = start + ctz64(((isSecond ? bySecond : byRecent) >> u64(gap & 63)) ^ ALL);
    if (end === at + 64 && gap < 61) end = endOfMatch(d, bytes, end, limit, far);
    end = Math.min(end, limit);
    const isRepeat = gap < 61 && start < last && end - start >= 3;
    let isFound = false;
    if (isThin && !isRepeat) {
      at = skim(d, f, bytes, work, oldest, at, Math.min(last, anchor + left));
      if (at >= last || at >= anchor + left) break;
      isFound = true;
      far = found;
      start = startOfMatch(d, bytes, at, Math.max(anchor, oldest + far), far);
      end = endOfMatch(d, bytes, at, limit, far);
      if (end - start < 32 && ++hits === 3) left = 0;
    } else if (!isRepeat || !hurries || gap > 4) {
      for (const stop = Math.min(isRepeat ? start + 1 : at + 61, last); at < stop; at++) {
        const byLong = exchange(f, bytes, tables, at, long, 0, oldest);
        const byShort = shorts > 0 ? exchange(f, bytes, tables, at, short, shorts, oldest) : 0;
        const other = byLong || byShort;
        if (other === 0) continue;
        const until = endOfMatch(d, bytes, at, limit, other);
        const since = startOfMatch(d, bytes, at, Math.max(anchor, oldest + other), other);
        const least = 4 + ((32 - Math.clz32(other)) >> 3);
        isFound = until - since >= least && (!isRepeat || until > end + 8 || Math.min(until, start) - since >= least);
        if (!isFound) continue;
        start = since;
        end = until;
        far = other;
        break;
      }
    }
    if (!isFound && !isRepeat) {
      if (at - anchor >= PATIENCE) break;
      continue;
    }
    store32(work, TAKEN_SPANS + 4 * taken, (((start - base) << 16) | (end - base)) >>> 0);
    store32(work, TAKEN_FARS + 4 * taken++, far);
    second = far === recent ? second : recent;
    recent = far;
    left -= start - anchor + 2;
    if (end - start > 128 && far > 64) for (let some = Math.max(start, end - far) + 32; some + 16 < end; some += 64) note(some);
    if (end < last) {
      if (isFound || !hurries) note(start + 2);
      note(end - 2);
    }
    at = anchor = end;
  }
  f.recent = recent;
  f.second = second;
  f.looked = Math.min(at, last);
  return taken;
}
