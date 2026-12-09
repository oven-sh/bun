"use dough";
// From matches to sequences
import { bitOf, check, either, int, isInside, load32, load64, store32, u64, wrapU64 } from "dough";
import { log2, signed32 } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { differences, matchLen } from "./bytes.ts";
import {
  COUNTS,
  COVERED_MIN,
  LITERAL_CODES,
  LITERAL_LENS,
  LITERALS,
  LOCAL,
  MATCH_CODES,
  MATCH_LENS,
  OFFSETS,
  Parser,
  WORK,
} from "./layout.ts";
import type { Job, List, Origin, Place, Position } from "./layout.ts";
import { cover, firstSlot, GOLDEN, MIXER } from "./tables.ts";

const WEIGHT = 8;

function raise(w: Uint8Array, at: int, by: u8): void {
  "use inline";
  store32(w, at, (load32(w, at) + by) >>> 0);
}

/** Positions count from `origin` on. Where matches overlap, the first one prevails. Only one in `stride` gets counted, if any. */
export function write(d: D, r: Job, origin: Origin, starts: List, ends: List, distances: List, count: Place, stride: Int<0, 8>): void {
  "use noinline";
  const { w, prefix, ladder } = r,
    isKept = r.foundEnd + 3 * count <= r.found.length;
  const out = isKept ? r.found : r.discarded,
    first = isKept ? r.foundEnd : 0;
  check(w.length >= WORK);
  if (isKept) r.foundEnd += 3 * count;
  let { recent, second, third } = r,
    end = (r.anchor - origin) | 0,
    unmatched: u32 = 0,
    to = first;
  for (let i = 0; i < count; i++, to = (to + 3) >>> 0) {
    const start = Math.max(signed32(w, starts + 4 * i), end),
      distance = load32(w, distances + 4 * i);
    const literals = (start - end) >>> 0;
    const hasLiterals = bitOf(literals !== 0);
    end = signed32(w, ends + 4 * i);
    unmatched = (unmatched + literals) >>> 0;
    const isRecent = distance === (recent & -hasLiterals) >>> 0,
      isSecond = distance === second;
    const value = either(isSecond, 1 + hasLiterals, either(distance === third, 2 + hasLiterals, (distance + 3) >>> 0));
    check(to + 3 <= out.length);
    out[to] = literals;
    out[to + 1] = (end - start - 3) >>> 0;
    out[to + 2] = either(isRecent, 1, value);
    third = either(isRecent, third, either(isSecond, third, second));
    second = either(isRecent, second, recent);
    recent = distance;
  }
  r.recent = recent;
  r.second = second;
  r.third = third;
  r.anchor = origin + end;
  ladder.misses = (ladder.misses - unmatched) >>> 0;
  ladder.sequences = (ladder.sequences + count) >>> 0;

  let some: u32 = 0,
    shortest: u32 = 0;
  const len = ladder.first.len;
  for (let i = 0; stride !== 0 && i < count; i += stride) {
    const at = first + 3 * i;
    check(at + 3 <= out.length);
    const literals = out[at],
      base = out[at + 1];
    const from = origin + signed32(w, ends + 4 * i) - 3 - base - literals;
    check(isInside(from, prefix.length - 2));
    for (const j of [0, 1, 2] as const) raise(w, COUNTS + LITERALS + 4 * prefix[from + j], either(literals > j, WEIGHT, 0));
    for (let j = 3, most = Math.min(literals, stride === 1 ? 256 : 0); j < most; j++)
      raise(w, COUNTS + LITERALS + 4 * prefix[from + j], WEIGHT);
    some = (some + Math.min(literals, 8)) >>> 0;
    shortest = (shortest + bitOf(base + 3 <= len)) >>> 0;
    raise(w, COUNTS + LITERAL_LENS + 4 * w[LITERAL_CODES + Math.min(literals, 63)], WEIGHT);
    raise(w, COUNTS + MATCH_LENS + 4 * w[MATCH_CODES + Math.min(base, 128)], WEIGHT);
    raise(w, COUNTS + OFFSETS + 4 * log2((out[at + 2] | 1) >>> 0), WEIGHT);
  }
  ladder.literals = (ladder.literals + stride * some) >>> 0;
  ladder.shortest = (ladder.shortest + stride * shortest) >>> 0;
}

export function writeOne(d: D, r: Job, start: Position, len: Position, distance: Position): void {
  store32(r.w, LOCAL, 0);
  store32(r.w, LOCAL + 4, len >>> 0);
  store32(r.w, LOCAL + 8, distance >>> 0);
  write(d, r, start, LOCAL, LOCAL + 4, LOCAL + 8, 1, r.parser === Parser.Brief ? 0 : 1);
}

/** How far a few literals and a repeat or a run go */
function cheaply(d: D, r: Job, at: Position): Position {
  const lenAt = (distance: u32): Position =>
    distance !== 0 && distance <= at && differences(d, r.prefix, at, r.prefix, at - distance) < 1 << 12
      ? 32 + matchLen(d, r, at + 32, distance, r.end)
      : 0;
  return Math.max(lenAt(r.recent), lenAt(bitOf(r.recent !== 1)));
}

/** What has ended a match may have ended an earlier one. The tables have what is nearest, which is not the longer period. */
export function recall(d: D, r: Job): void {
  const { prefix, ladder, found } = r;
  while (r.foundEnd !== r.firstFound && r.anchor + COVERED_MIN <= prefix.length) {
    const at = r.anchor;
    const repeated = cheaply(d, r, at);
    if (at + repeated + 32 > prefix.length) return;
    let bestLen = Math.max(200, repeated + 8),
      bestDistance = 0;
    const consider = (distance: Position): void => {
      if (distance === 0 || distance > Math.min(at, r.maxDistance) || at + bestLen >= prefix.length) return;
      const last = at + bestLen - 7;
      if (load64(prefix, at) !== load64(prefix, at - distance) || load64(prefix, last) !== load64(prefix, last - distance)) return;
      const len = matchLen(d, r, at, distance, prefix.length);
      if (len <= bestLen) return;
      bestLen = len;
      bestDistance = distance;
    };
    let back = 0;
    for (let it = r.foundEnd - 3; it >= Math.max(r.firstFound, r.foundEnd - 3 * 32); it -= 3)
      consider((back += (found[it] + found[it + 1] + 3) >>> 0));
    // The first table has room for what is at both ends of the repeat.
    if (repeated !== 0) {
      const hash = wrapU64(((load64(prefix, at) * GOLDEN + load64(prefix, at + repeated)) * MIXER + u64(repeated)) * GOLDEN);
      const entry = ((int((hash >> 8n) & 0xffffffffn) << ladder.indexBits) + ladder.index + at) >>> 0,
        slot = 4 * int(hash >> u64(64 - ladder.first.log));
      const old = load32(ladder.entries, slot);
      store32(ladder.entries, slot, entry);
      consider((entry - old) >>> 0);
    }
    const [slot, entry] = firstSlot(r, ladder, at);
    consider((entry - load32(ladder.entries, slot)) >>> 0);
    if (bestDistance === 0 || (repeated !== 0 && bestLen < repeated + cheaply(d, r, at + repeated))) return;
    writeOne(d, r, at, bestLen, bestDistance);
    cover(d, r, at, r.anchor);
  }
}
