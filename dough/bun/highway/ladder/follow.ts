"use dough";
// From the cheapest way to sequences
import {
  add,
  bitOf,
  check,
  choose,
  ctz64,
  either,
  gtSigned,
  int,
  load16,
  load32,
  maxSigned32,
  min32,
  minSigned32,
  store,
  store32,
} from "dough";
import { sub, u64 } from "dough";
import { all, log2, lowest, signed16, signed32, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { commonLen, differences, matchLen } from "./bytes.ts";
import { BEHIND, CHUNK, CUTS, DISTANCES, ENDS, NEXT, Parser, PATH_DISTANCES, PATH_ENDS, PATH_STARTS, PLACE } from "./layout.ts";
import { REPEAT_ENDS, REPEAT_STARTS, ROUGH_MATCH_LEN, ROUGH_OFFSET, SPAN, STARTS, WORK } from "./layout.ts";
import type { Job, Place, Position } from "./layout.ts";
import { NONE, REPEATED } from "./links.ts";
import { lookUp } from "./prices.ts";
import { write, writeOne } from "./writer.ts";

/** What chooses does not see that what is repeated can be repeated again. For a few matches. How many there are now */
function preferRepeats<T extends Exact<boolean>>(d: D, r: Job, count: Place, ceiling: int, hasTime: T): Place {
  "use noinline";
  const { w, prefix, origin, mostlyRepeats } = r;
  check(w.length >= WORK);
  const last = Math.min(prefix.length - 33 - origin, ceiling),
    enough = mostlyRepeats ? 8 : 16;
  let end = r.anchor - origin;
  const usable = (distance: u32): u32 => (end >= 0 && (distance - 1) >>> 0 < r.maxDistance ? distance : 0xffffffff);
  let recent = usable(r.recent),
    second = usable(r.second),
    third = usable(r.third),
    covered = end + 3,
    kept: Place = 0;
  for (const list of [PATH_STARTS, PATH_ENDS, PATH_DISTANCES] as const) w.copyWithin(list + 4 * SPAN, list, list + 4 * count);
  for (let i = SPAN; i < SPAN + count; i++) {
    let start: int = signed32(w, PATH_STARTS + 4 * i),
      stop: int = signed32(w, PATH_ENDS + 4 * i),
      distance = load32(w, PATH_DISTANCES + 4 * i);
    if (stop < covered || stop - start < 3) continue;
    if (end < last && recent <= origin + end) {
      const next = origin + end + 1;
      const differ = u64(differences(d, prefix, next, prefix, next - recent)) | 0x100000000n;
      const two = differ | (differ >> 1n);
      const gap = mostlyRepeats && distance > recent ? lowest((~int((two | (two >> 2n)) & 0xffffffffn) | 4) >>> 0) : 0;
      const needed = Math.max(stop - end - 1 - gap, enough >> 1);
      if (ctz64(differ >> u64(gap)) >= Math.min(needed - bitOf(mostlyRepeats), enough)) {
        const from = next + gap;
        const len = commonLen(d, prefix, from, prefix, from - recent, last + 32 - end - gap);
        if (len >= 3 && (len + 4 >= needed || (covered === end + 3 && 3 * len >= needed))) {
          start = end + gap + bitOf(prefix[from - 1] !== prefix[from - 1 - recent]);
          stop = end + gap + 1 + len;
          distance = recent;
          covered = stop + 3;
          i--;
        }
      }
    }
    // Those that go further are worth some literals.
    const consider = (other: u32): void => {
      if (covered === stop + 3 || distance === recent || end >= last || other > origin + end) return;
      const next = origin + end;
      const differ = differences(d, prefix, next, prefix, next - other) & 0xfffff;
      if (differ >= 16) return;
      const gap = log2(2 * differ + 1);
      const len = commonLen(d, prefix, next + gap, prefix, next + gap - other, last + 32 - end - gap);
      if (len < 3 || end + gap + len < stop + 8 * Math.max(end + gap - Math.max(start, end) - 1, 0)) return;
      start = end + gap;
      stop = start + len;
      distance = other;
      covered = stop + 3;
    };
    if (hasTime) {
      consider(recent);
      consider(second);
      consider(third);
    }
    const isRecent = distance === recent;
    third = either(isRecent || distance === second, third, second);
    second = either(isRecent, second, recent);
    if (kept !== 0 && start <= end && isRecent) {
      start = signed32(w, PATH_STARTS + 4 * --kept);
      stop = Math.max(stop, end);
    }
    store32(w, PATH_STARTS + 4 * kept, start >>> 0);
    store32(w, PATH_ENDS + 4 * kept, stop >>> 0);
    store32(w, PATH_DISTANCES + 4 * kept, distance);
    end = stop;
    recent = distance;
    kept = (kept + 1) & PLACE;
  }
  return kept;
}

/** Where to go on */
export function follow<R extends Exact<boolean>>(d: D, r: Job, first: Place, sure: Place, repeats: R): Position {
  "use noinline";
  const LEAST = 3,
    { w, origin } = r;
  check(w.length >= WORK);
  let count: Place = 0;
  for (let i = first; i !== NONE;) {
    const next = load16(w, NEXT + 2 * i),
      distance = load32(w, DISTANCES + 4 * i);
    store32(w, PATH_STARTS + 4 * count, signed16(w, STARTS + 2 * i) >>> 0);
    store32(w, PATH_ENDS + 4 * count, signed16(w, ENDS + 2 * i) >>> 0);
    store32(w, PATH_DISTANCES + 4 * count, distance);
    store32(w, PATH_DISTANCES + 4 * count + 4, distance);
    if (repeats) {
      store32(w, PATH_STARTS + 4 * count + 4, signed16(w, REPEAT_STARTS + 2 * i) >>> 0);
      store32(w, PATH_ENDS + 4 * count + 4, signed16(w, REPEAT_ENDS + 2 * i) >>> 0);
    }
    count = (count + 1 + (repeats ? (next & REPEATED) >> 12 : 0)) & PLACE;
    i = next & NONE;
  }
  // Where repeats are common or matches long, and now and then to see if they could be.
  const isBelow = (share: u8): boolean => count * share + BEHIND < Math.min(sure + 64, SPAN);
  if (isBelow(r.mostlyRepeats || Math.trunc(r.floor / CHUNK) % 32 < 2 ? 4 : w[ROUGH_OFFSET] < 18 ? 16 : 40)) {
    count = isBelow(16) ? preferRepeats(d, r, count, sure + 64, true) : preferRepeats(d, r, count, sure + 64, false);
  }
  // Leaves room for those that follow, and drops those that get too short.
  let latest = 32767,
    kept = count,
    unsure = 0;
  store32(w, PATH_STARTS + 4 * count, 32767);
  store32(w, PATH_ENDS + 4 * count, 32767);
  for (let i = count - 1; i >= 0; i--) {
    const start = signed32(w, PATH_STARTS + 4 * i),
      end = Math.min(signed32(w, PATH_ENDS + 4 * i), latest - LEAST);
    if (end - start < LEAST) continue;
    kept = (kept - 1) & PLACE;
    unsure += bitOf(end > sure);
    latest = end;
    store32(w, PATH_STARTS + 4 * kept, start >>> 0);
    store32(w, PATH_ENDS + 4 * kept, end >>> 0);
    store32(w, PATH_DISTANCES + 4 * kept, load32(w, PATH_DISTANCES + 4 * i));
  }
  const starts = PATH_STARTS + 4 * kept,
    ends = PATH_ENDS + 4 * kept,
    distances = PATH_DISTANCES + 4 * kept,
    anchor = (r.anchor - origin) | 0;
  count = (count - kept - unsure) & PLACE;
  store32(w, CUTS - 4, anchor >>> 0);
  store32(w, ends - 4, anchor >>> 0);
  // The last offset can only be repeated after a literal.
  if (signed32(w, starts) === anchor && load32(w, distances) === r.recent && signed32(w, ends) - anchor > LEAST)
    store32(w, starts, (anchor + 1) >>> 0);
  const price = (len: u32x8): u32x8 => lookUp(d, w, ROUGH_MATCH_LEN, min32(len, all(d, 31)));
  for (let i = 0; i < 4 * count; i += 32) {
    const late = words(d, w, ends + i),
      start = maxSigned32(words(d, w, starts + i), words(d, w, ends + i - 4)),
      nextEnd = words(d, w, ends + i + 4);
    const early = minSigned32(maxSigned32(words(d, w, starts + i + 4), add(start, all(d, LEAST))), late);
    const ifLate = add(price(sub(late, start)), price(sub(nextEnd, late)));
    store(w, CUTS + i, choose(gtSigned(ifLate, add(price(sub(early, start)), price(sub(nextEnd, early)))), early, late));
  }
  write(d, r, origin, starts, CUTS, distances, count, r.parser === Parser.LinkedExactly ? 1 : r.floor < 8192 ? 2 : 8);
  if (unsure === 0) return Math.max(origin + sure, r.anchor);
  const start = Math.max(signed32(w, starts + 4 * count), signed32(w, CUTS + 4 * count - 4)),
    distance = load32(w, distances + 4 * count);
  const len = signed32(w, ends + 4 * count) - start;
  if (len >= 64 || origin + start <= r.floor)
    writeOne(d, r, origin + start, Math.max(matchLen(d, r, origin + start, distance, r.end), len), distance);
  return Math.max(origin + Math.min(sure, start), r.anchor);
}
