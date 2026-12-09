"use dough";
// From match to match, which leaves in the tables where matches start and end
import { check, either, int, isInside, load32, load64, store32, u64, wrapU64 } from "dough";
import { ALL, log2 } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { extendIn } from "./common.ts";
import { ENTRY, MATCH_MIN, MULTIPLIER, OFFSETS, SPANS, WORK } from "./layout.ts";
import type { Count, Entry, Position, Stages } from "./layout.ts";
import { findPeriod } from "./open.ts";
import { factorFor, shiftFor } from "./pick.ts";

type Four = [u32, u32, u32, u32];

function wordAt(bytes: Uint8Array, at: int): u64 {
  "use inline";
  check(isInside(at, bytes.length - 7));
  return load64(bytes, at);
}

function isSame(bytes: Uint8Array, at: Position, offset: u32): boolean {
  "use inline";
  check(isInside(at, bytes.length - 3) && isInside(at - offset, bytes.length - 3));
  return load32(bytes, at) === load32(bytes, at - offset);
}

function entryOf(hash: u64, index: int): u32 {
  "use inline";
  return ((int(hash & 0xff000000n) | 0) + index) >>> 0;
}

/** What was there */
function swap(table: Lasting<u32[]>, slot: u32, entry: u32): u32 {
  "use inline";
  check(isInside(slot, table.length));
  const old = table[slot];
  table[slot] = entry;
  return old;
}

/** Fills the spans and offsets. */
export function walk<W extends Exact<1 | 4>>(d: D, c: Stages, shortLen: Int<4, 8>, ways: W): Count {
  "use noinline";
  const { w, bytes, base, long, short, firstIndex, maxDistance } = c;
  check(w.length >= WORK);
  const limit = base + c.longest,
    first = base + c.start,
    mask = ALL >> u64(64 - 8 * shortLen),
    factor = factorFor(shortLen),
    longShift = u64(shiftFor(long)),
    shortShift = u64(shiftFor(short));
  const exchangeShort = (at: Position): u32 => {
    "use inline";
    const hash = wrapU64((wordAt(bytes, at) & mask) * factor);
    const entry = entryOf(hash, firstIndex + at);
    return (entry - swap(short, int((hash >> shortShift) & 0xffffffffn), entry)) >>> 0;
  };
  // The latest entry is where the stages look for it.
  const exchangeLong = (at: Position): Four => {
    "use inline";
    const hash = wrapU64(wordAt(bytes, at) * MULTIPLIER);
    const entry = entryOf(hash, firstIndex + at),
      slot = int((hash >> longShift) & 0xffffffffn);
    const a = swap(long, slot, entry);
    if (ways === 1) return [(entry - a) >>> 0, 0, 0, 0];
    const b = swap(long, (slot ^ 1) >>> 0, a);
    const e = swap(long, (slot ^ 2) >>> 0, b);
    return [(entry - a) >>> 0, (entry - b) >>> 0, (entry - e) >>> 0, (entry - swap(long, (slot ^ 3) >>> 0, e)) >>> 0];
  };
  let recent = c.recent,
    second = c.second,
    to: Entry = 0,
    across: Four = [0, 0, 0, 0],
    anchor: Position = Math.max(c.anchor, base),
    last: Position = base + c.end;
  for (let at: Position = Math.max(anchor, first); at + 1 < last;) {
    const byLong = exchangeLong(at),
      byShort = exchangeShort(at);
    let start = at,
      end: Position = 0,
      offset: u32 = 0,
      best = 0;
    const offer = (from: Position, candidate: u32, cost: int): void => {
      "use inline";
      if ((candidate - 1) >>> 0 >= Math.min(maxDistance, from) || !isSame(bytes, from, candidate)) return;
      if (best !== 0 && (end === limit || !isSame(bytes, Math.max(end - 3, 0), candidate))) return;
      const until = extendIn(d, bytes, from + MATCH_MIN, candidate, limit);
      const gain = 4 * (until - from) - cost;
      if (gain <= best) return;
      best = gain;
      start = from;
      end = until;
      offset = candidate;
    };
    const offerAll = (from: Position, some: Four, cost: int): void => {
      "use inline";
      offer(from, some[0], log2((some[0] | 1) >>> 0) + cost);
      if (ways === 1) return;
      offer(from, some[1], log2((some[1] | 1) >>> 0) + cost);
      offer(from, some[2], log2((some[2] | 1) >>> 0) + cost);
      offer(from, some[3], log2((some[3] | 1) >>> 0) + cost);
    };
    if (at === anchor) offer(at, second, 0);
    offer(at + 1, recent, 0);
    // What follows is likely to repeat the offset again.
    const loss = best !== 0 ? 40 : 0;
    if (at === anchor) offerAll(at, across, loss);
    offerAll(at, byLong, loss);
    if (best === 0 || ways > 1) {
      offer(at, byShort, log2((byShort | 1) >>> 0) + loss);
      if (best === 0) {
        // The stages are faster at finding nothing.
        if (++at - Math.max(anchor, first) === 128) last = at;
        continue;
      }
      offerAll(at + 1, exchangeLong(at + 1), loss);
    }
    while (start > anchor && start > offset && bytes[start - 1] === bytes[start - 1 - offset]) start--;
    store32(w, SPANS + to, ((start - base) | ((end - base) << 16)) >>> 0);
    store32(w, OFFSETS + to, offset);
    to = (to + 4) & ENTRY;
    second = either(offset === recent, second, recent);
    recent = offset;
    if (end + 8 <= bytes.length) {
      exchangeLong(at + 2);
      across = exchangeLong(end - 2);
      exchangeShort(at + 2);
      exchangeShort(end - 1);
    }
    at = anchor = end;
  }
  c.end = last - base;
  return to >> 2;
}

/** The same, but it takes the first match that it comes across, and leaves the table for long ones alone. */
export function hurry(d: D, c: Stages, shortLen: Int<4, 8>): Count {
  const { w, bytes, base, short, firstIndex, maxDistance } = c;
  check(w.length >= WORK);
  const limit = base + c.longest,
    last = base + c.end,
    mask = ALL >> u64(64 - 8 * shortLen),
    factor = factorFor(shortLen),
    shift = u64(shiftFor(short));
  const exchange = (at: Position): u32 => {
    "use inline";
    const hash = wrapU64((wordAt(bytes, at) & mask) * factor);
    const entry = entryOf(hash, firstIndex + at);
    return (entry - swap(short, int((hash >> shift) & 0xffffffffn), entry)) >>> 0;
  };
  let anchor: Position = Math.max(c.anchor, base);
  let at: Position = Math.max(anchor, base + Math.max(c.start, 1));
  const usable = (offset: u32): u32 => ((offset - 1) >>> 0 < Math.min(maxDistance, at) ? offset : 1);
  let recent = usable(c.recent),
    second = usable(c.second),
    to: Entry = 0;
  // A multiple of it would go on repeating.
  const period = (recent - 2) >>> 0 < 15 ? findPeriod(d, c) : 0;
  if (period !== 0) recent = second = usable(period);
  while (at + 2 < last) {
    let offset = exchange(at),
      found = at;
    if (isSame(bytes, at, second)) offset = second;
    else {
      for (const stop = Math.min(last - 2, at + 128); ; offset = exchange((found = at))) {
        if (isSame(bytes, at + 2, recent)) {
          found = at + 2;
          offset = recent;
          break;
        }
        if ((offset - 1) >>> 0 < Math.min(maxDistance, at) && ((wordAt(bytes, at) ^ wordAt(bytes, at - offset)) & 0xffffffffffn) === 0n) {
          if (wordAt(bytes, at + 2) === wordAt(bytes, at + 2 - second)) {
            found = at + 2;
            offset = second;
          }
          break;
        }
        if (++at === stop) {
          c.end = at + 2 - base;
          return to >> 2;
        }
      }
    }
    const end = extendIn(d, bytes, found + MATCH_MIN, offset, limit);
    while (found > anchor && found > offset && bytes[found - 1] === bytes[found - 1 - offset]) found--;
    store32(w, SPANS + to, ((found - base) | ((end - base) << 16)) >>> 0);
    store32(w, OFFSETS + to, offset);
    to = (to + 4) & ENTRY;
    second = either(offset === recent, second, recent);
    recent = offset;
    if (end + 8 <= bytes.length) {
      exchange(at + 1);
      exchange(at + 2);
      exchange(end - 2);
    }
    at = anchor = end;
  }
  return to >> 2;
}
