"use dough";
// Longer matches from further back, and matches that are taken as they come
import { isInside, load16, load32, requires, store16, store32, swap32 } from "dough";
import type { D } from "../lanes.ts";
import { differing, endOfMatch, leadingZeros, scaled } from "./common.ts";
import { usedOf } from "./hash.ts";
import { BASE, DISTANCES, ENDS, MAX_MATCH, MAX_MATCHES, NEAR, NEXT, ODD, ORIGIN, STARTS, TAG_MASK, WORK } from "./layout.ts";
import type { Batch, Match } from "./layout.ts";

function bitsOf(half: u32): int {
  return (half >>> 23) - 127 + 14;
}

function nextOf(w: Uint8Array, match: Match): Match {
  "use inline";
  requires(w.length >= WORK);
  return load16(w, NEXT + 2 * match) & MAX_MATCHES;
}

/** Looks for longer matches among the earlier copies of the bytes where one ends, as long as that pays. Whether it has */
export function extend(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, start: Match, free: Match, gramLen: u8, least: u8): boolean {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { hashed, links, linkMask, depth } = b;
  const stamp = b.stamp - ORIGIN,
    linked = Math.min(b.linked, linkMask - 8);
  const full = ((b.to - b.from) * depth) >> 5;
  // In bits for each try.
  const need = depth === 1 ? 3 : 1;
  let patience = full,
    credit = need * (b.didLinksPay ? 256 : 40),
    total = 0,
    match = start,
    spare = free,
    at: u16 = b.from;
  while (patience > 0 && credit > 0 && match !== 0) {
    const next = nextOf(w, match);
    if (next === 0) break;
    const first = Math.max(load16(w, STARTS + 2 * match), at),
      end = load16(w, ENDS + 2 * match);
    const begin = end - (((end - first) >>> 0) % MAX_MATCH);
    let anchor = Math.max(begin, end + 1 - gramLen);
    const longest = Math.min(b.end, begin + MAX_MATCH),
      farthest = Math.min(b.window, b.history + begin - ORIGIN);
    let saved = 0;
    patience -= 2;
    credit -= need;
    if (anchor < hashed && begin !== end && spare < MAX_MATCHES) {
      const needed = -1 << (32 - Math.min(32, end + 1 - begin));
      let distance: int = links[(stamp + anchor) & linkMask];
      // The end of a run tells more.
      if (distance <= 4) {
        const ofRun = endOfMatch(d, bytes, anchor, longest, distance);
        anchor = Math.min(Math.max(ofRun + 1 - gramLen, anchor), hashed - 1);
      }
      distance = 0;
      for (let steps = 8 * depth; steps !== 0 && distance + hashed - anchor <= linked; steps--, patience--) {
        distance += links[(stamp + anchor - distance) & linkMask];
        if (!isInside(distance - 1, farthest)) break;
        if ((differing(d, bytes, end - 31, distance) & needed) !== 0) continue;
        const stop = Math.min(longest, endOfMatch(d, bytes, begin, longest, distance));
        if (stop < Math.max(end + 1, begin + 4)) continue;
        let other = next,
          covered: int = end;
        saved = bitsOf(load32(w, DISTANCES + 4 * match)) - bitsOf(scaled(distance));
        for (; other !== 0 && covered < stop; other = nextOf(w, other)) {
          const from = Math.min(Math.max(load16(w, STARTS + 2 * other), covered), stop),
            to = load16(w, ENDS + 2 * other);
          const cost = bitsOf(load32(w, DISTANCES + 4 * other));
          saved += 6 * (from - covered);
          if (to >= stop + 4 || from === stop) {
            saved += Math.trunc(Math.imul(cost, stop - from) / (to < from ? MAX_MATCH : Math.min(to - from, MAX_MATCH)));
            break;
          }
          saved += cost - 8 * (Math.max(to, stop) - stop);
          covered = to;
        }
        if (saved > least) {
          if (begin !== first) {
            at = begin;
            store16(w, ENDS + 2 * match, begin);
            store16(w, STARTS + 2 * spare, begin);
            store16(w, NEXT + 2 * match, spare);
            match = spare++;
          }
          store16(w, ENDS + 2 * match, stop);
          store32(w, DISTANCES + 4 * match, scaled(distance));
          store16(w, NEXT + 2 * match, other);
          break;
        }
      }
    }
    if (saved > least) {
      total += saved;
      credit = Math.min(credit + saved, need * 256);
      patience = Math.min(patience + Math.imul(3 * saved, depth), full);
    } else {
      patience = Math.min(patience + (Math.imul(Math.max((end - first) >>> 0, 8) - 8, depth) >>> 2), full);
      match = next;
      at = end;
    }
  }
  return 32 * Math.imul(total, depth * depth) > b.to - b.from && patience > 0 && credit > 0;
}

/** Hashes only what is between matches, and takes what it finds. The first of that */
export function takeFirst<L extends Exact<boolean>>(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, isLong: L): Match {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { hashed, end, window } = b;
  const { entries, mask } = b.tables[0];
  const used = usedOf(b.tables[0]),
    stamp = b.stamp - ORIGIN;
  const put = (at: u16): u32 => {
    "use inline";
    const four = load32(bytes, BASE + at);
    const gram = isLong ? (four + Math.imul(load32(bytes, BASE + at + 4) & used, ODD)) | 0 : four;
    const entry = (stamp + at + (gram & TAG_MASK)) >>> 0,
      slot = swap32(Math.imul(gram, ODD) >>> 0) & mask;
    const old = entries[slot];
    entries[slot] = entry;
    return (entry - old) >>> 0;
  };
  for (let at = ORIGIN; at < b.from; at++) put(at);
  let count: Match = 0;
  for (let at: Int<0, 65600> = b.from; at < hashed; at++) {
    const distance = put(at),
      history = b.history + at - ORIGIN;
    if (!isInside(distance - 1, Math.min(window, history))) continue;
    const stop = endOfMatch(d, bytes, at, end, distance);
    if (Math.min(stop, end) < at + 4) continue;
    store16(w, NEXT + 2 * count, count + 1);
    count = (count + 1) & MAX_MATCHES;
    const back = leadingZeros((differing(d, bytes, at - 32, distance) | 1) >>> 0);
    store16(w, STARTS + 2 * count, at - Math.min(history - distance, back));
    store16(w, ENDS + 2 * count, Math.min(stop, end));
    store32(w, DISTANCES + 4 * count, scaled(distance));
    if (stop > at + 64 && distance >= 64) for (at += 32; at + 1 < Math.min(stop, hashed); at += 32) put(at);
    at = stop - 1;
    put(Math.min(at, hashed - 1));
  }
  store16(w, NEXT + 2 * count, 0);
  return count !== 0 ? 1 : 0;
}
