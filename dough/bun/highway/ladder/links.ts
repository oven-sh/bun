"use dough";
// Chains of matches that overlap, for the quicker parsers
import {
  add,
  and,
  andNot,
  as16,
  as8,
  at128,
  check,
  clz64,
  eq,
  gtSigned,
  int,
  join,
  load,
  load16,
  load32,
  load64,
  maxSigned16,
} from "dough";
import {
  maxSigned32,
  min32,
  mul,
  or,
  prefetch,
  shl,
  shr,
  shrEach32,
  splat16,
  store,
  store16,
  store32,
  sub,
  topBits,
  u16x8,
  u64,
} from "dough";
import { wrapU64 } from "dough";
import { all, all16, bitsOfMask, halves, iota, log2, lowest, narrowedHalf, signed16, signed32, widenedSigned, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { differences, logs, matchLen, matchLenBefore } from "./bytes.ts";
import { appendSetBits, BEFORE, DISTANCES, ENDS, FIRST, FOUND_DISTANCES, FOUND_ENDS, FOUND_SAME, FOUND_STARTS, GUARD } from "./layout.ts";
import { INSIDE, LAST, NEVER, NEXT, OWN, PLACE, REPEAT_ENDS, REPEAT_LAST, REPEAT_PRICE, REPEAT_STARTS, REST } from "./layout.ts";
import { ROUGH_LITERALS, ROUGH_MATCH_LEN, ROUGH_OFFSET, SAME, STARTS, TAGS, VALID, WORK } from "./layout.ts";
import type { Job, List, Place } from "./layout.ts";
import { LINK_BITS, lookUp } from "./prices.ts";

export const REPEATED = 1 << 12;
export const NONE = REPEATED - 1;
const LANES = 8;
const ats: Inline<Uint16Array, 8> = new Uint16Array(LANES);
const distances: Inline<Uint32Array, 8> = new Uint32Array(LANES);
const outs: Inline<Uint16Array, 8> = new Uint16Array(LANES);
const limits: Inline<Uint16Array, 8> = new Uint16Array(LANES);
const numbers: Inline<Uint8Array, 8> = new Uint8Array(LANES);
const ends: Inline<Uint16Array, 8> = new Uint16Array(LANES);
type Lane = Int<0, 7>;

function stepSlowly(d: D, r: Job, lane: Lane, floor: Place, ceiling: Place): Place {
  "use noinline";
  const w = r.w,
    at = ats[lane] & PLACE,
    distance = distances[lane];
  const position = r.origin + at;
  check(w.length >= WORK);
  if (distance > position + r.older.length) return (at + (distance === 0xffffffff ? 1 : 0)) & PLACE;
  const out = outs[lane]++ & PLACE,
    start = (at - matchLenBefore(d, r, position, distance, at - floor)) & PLACE;
  store16(w, FOUND_ENDS + 2 * out, (at + matchLen(d, r, position, distance, ceiling - at)) & 0xffff);
  store32(w, FOUND_SAME + 4 * out, 0);
  store32(w, FOUND_DISTANCES + 4 * out, distance);
  store16(w, FOUND_STARTS + 2 * out, start);
  return start;
}

/** How many shares there are, which are `share` long */
function goBackwards<O extends Exact<boolean>>(
  d: D,
  r: Job,
  floor: Place,
  from: Place,
  to: Place,
  share: Place,
  ceiling: Place,
  hasOlder: O,
): Int<0, 8> {
  "use noinline";
  const { w, prefix, older, origin } = r;
  check(w.length >= WORK);
  const last = prefix.length - 32 - origin;
  // Where there is none for a while, the distance is invalid.
  const aim = (lane: Lane, end: Place): void => {
    "use inline";
    const valid = wrapU64(load64(w, VALID + ((end - 1) >> 3) - 7) << u64(-end & 7)) >> 7n;
    const at = (end + 5 - clz64(wrapU64(2n * valid + 1n))) & PLACE;
    const distance = valid === 0n ? 0xffffffff : load32(w, FIRST + 4 * at);
    ats[lane] = at;
    distances[lane] = distance;
    prefetch(d, prefix, origin + at - distance);
  };
  let live = 0,
    shares = 0;
  for (let end = to; end > from; end = Math.max(end - share, 0), shares++) {
    const lane = live & 7,
      limit = Math.max(from, end - share);
    outs[lane] = to - end + 8 * shares;
    limits[lane] = limit;
    numbers[lane] = shares;
    let start = end;
    while (start > limit) {
      aim(lane, start);
      if (ats[lane] <= last) break;
      start = stepSlowly(d, r, lane, floor, ceiling);
    }
    ends[shares & 7] = outs[lane];
    if (start > limit) live++;
  }
  while (live !== 0) {
    for (let i = 0; i < live; i++) {
      const lane = i & 7;
      const at = ats[lane] & PLACE,
        distance = distances[lane];
      const position = origin + at;
      const source = position - distance;
      const isOlder = hasOlder && source <= -32 && source - 32 + older.length >= 0 && position >= 32;
      if (source < 32 && !isOlder) {
        ats[lane] = stepSlowly(d, r, lane, floor, ceiling);
        continue;
      }
      const out = outs[lane]++ & PLACE;
      const forth = isOlder
        ? differences(d, prefix, position, older, older.length + source)
        : differences(d, prefix, position, prefix, source);
      const back = isOlder
        ? differences(d, prefix, position - 32, older, older.length + source - 32)
        : differences(d, prefix, position - 32, prefix, source - 32);
      const start = back !== 0 ? at - 31 + log2(back) : at - matchLenBefore(d, r, position, distance, Math.max(at - floor, 0));
      store16(w, FOUND_ENDS + 2 * out, at);
      store32(w, FOUND_SAME + 4 * out, ~forth >>> 0);
      store32(w, FOUND_DISTANCES + 4 * out, distance);
      store16(w, FOUND_STARTS + 2 * out, start & 0xffff);
      ats[lane] = start;
    }
    for (let i = 0; i < live; i++) {
      const lane = i & 7;
      if (ats[lane] > limits[lane]) {
        aim(lane, ats[lane] & PLACE);
        continue;
      }
      const other = --live & 7;
      ends[numbers[lane] & 7] = outs[lane];
      ats[lane] = ats[other];
      outs[lane] = outs[other];
      limits[lane] = limits[other];
      numbers[lane] = numbers[other];
      i--;
    }
  }
  return shares;
}

/** Goes backwards from match to match. Each has the byte before the last one, or else the next that has a distance. How many there are */
export function link<O extends Exact<boolean>>(d: D, r: Job, floor: Place, from: Place, to: Place, hasOlder: O): Place {
  const SURE = 18,
    { w, prefix, origin } = r,
    narrow = at128(d);
  check(w.length >= WORK);
  const last = prefix.length - 32 - origin,
    share = Math.max((to - from + LANES - 1) >> 3, 64);
  const ceiling = Math.min(to + 64, last + 32) & PLACE;
  const shares = goBackwards(d, r, floor, from, to, share, ceiling, hasOlder);

  // Leaves which of the bytes from the end on are the same again.
  let count: Place = 0,
    unsure = 0;
  store(w, STARTS - 2 * GUARD, all16(d, 32767));
  for (let number = 0; number < shares; number++) {
    const end = ends[number & 7] & PLACE;
    let first = Math.imul(number, share + 8) & PLACE;
    store(w, FOUND_SAME + 4 * end, all(d, 0));
    while (first < end && Math.max(signed16(w, FOUND_STARTS + 2 * first), floor) >= signed16(w, STARTS + 2 * count - 2)) first++;
    let place = splat16(narrow, count);
    for (let i = first; i < end; i += 8) {
      const same = words(d, w, FOUND_SAME + 4 * i),
        out = (count + i - first) & PLACE;
      const some = andNot(same, all(d, 1 << SURE));
      const len = logs(d, andNot(add(some, all(d, 1)), some));
      store(w, STARTS + 2 * out, maxSigned16(as16(load(narrow, w, FOUND_STARTS + 2 * i)), splat16(narrow, floor)));
      store(w, ENDS + 2 * out, narrowedHalf(add(widenedSigned(d, w, FOUND_ENDS + 2 * i), len)));
      store(w, DISTANCES + 4 * out, words(d, w, FOUND_DISTANCES + 4 * i));
      store(w, SAME + 4 * out, shrEach32(d, same, len));
      unsure = (unsure + appendSetBits(d, w, TAGS + (unsure & 8191), bitsOfMask(eq(len, all(d, SURE))), place)) & 8191;
      place = add(place, splat16(narrow, 8));
    }
    count = (count + end - first) & PLACE;
  }
  for (const list of [STARTS, ENDS, REPEAT_ENDS] as const) store(w, list + 2 * count, all(d, 0));
  for (const list of [DISTANCES, SAME] as const) w.fill(0, list + 4 * count, list + 4 * count + 64);
  for (let it = 0; it < unsure; it += 2) {
    const i = load16(w, TAGS + it) & PLACE;
    const distance = load32(w, DISTANCES + 4 * i),
      known = load16(w, ENDS + 2 * i);
    const end = known + matchLen(d, r, origin + known, distance, ceiling - known);
    const isInside = end <= last && distance + 32 <= origin + end;
    store16(w, ENDS + 2 * i, end & 0xffff);
    store32(w, SAME + 4 * i, isInside ? ~differences(d, prefix, origin + end, prefix, origin + end - distance) >>> 0 : 0);
  }
  return count;
}

/** For each match, finds the last one that starts until its end. */
function findLast(d: D, w: Uint8Array, count: Place, ends: List, last: List): void {
  check(w.length >= WORK);
  let number = sub(join(d, u16x8(0, 1, 2, 3, 4, 5, 6, 7), u16x8(8, 9, 10, 11, 12, 13, 14, 15)), all16(d, 8));
  for (let i = 0; i < count; i += 16) {
    const end = halves(d, w, ends + 2 * i);
    let found = number;
    for (const tried of [1, 2, 3, 4, 5, 6, 7, 8] as const) found = sub(found, gtSigned(halves(d, w, STARTS + 2 * (i - tried)), end));
    store(w, last + 2 * i, found);
    for (let more = int(topBits(as8(eq(found, number))) & 0x55555555n); more !== 0 && i + (lowest(more) >> 1) < count; more &= more - 1) {
      const at = i + (lowest(more) >> 1);
      let it = load16(w, last + 2 * at);
      while (signed16(w, STARTS + 2 * it - 2) <= signed16(w, ends + 2 * at)) it--;
      store16(w, last + 2 * at, it);
    }
    number = add(number, all16(d, 16));
  }
}

function priceAll<R extends Exact<boolean>>(d: D, r: Job, count: Place, repeats: R): void {
  const w = r.w;
  check(w.length >= WORK);
  const repeat = all(d, (w[ROUGH_OFFSET] << LINK_BITS) + r.firstLiteral + REPEATED);
  let number = iota(d, 0);
  for (let i = 0; i < count + 2; i += 8) {
    const start = widenedSigned(d, w, STARTS + 2 * i),
      end = widenedSigned(d, w, ENDS + 2 * i),
      code = logs(d, add(words(d, w, DISTANCES + 4 * i), all(d, 3)));
    const own = add(lookUp(d, w, ROUGH_OFFSET, code), lookUp(d, w, ROUGH_MATCH_LEN, min32(sub(end, start), all(d, 31))));
    store(w, OWN + 4 * i, or(shl(own, LINK_BITS), number));
    store(w, INSIDE + 4 * i, all(d, NEVER));
    number = add(number, all(d, 8));
    if (!repeats) continue;
    const same = andNot(words(d, w, SAME + 4 * i), all(d, 1));
    const three = and(and(same, shr(same, 1)), and(shr(same, 2), all(d, 0x1ff)));
    const gap = maxSigned32(logs(d, and(three, sub(all(d, 0), three))), all(d, 0));
    const rest = andNot(shrEach32(d, same, gap), all(d, 1 << 30));
    const len = logs(d, andNot(add(rest, all(d, 1)), rest));
    store(w, REPEAT_STARTS + 2 * i, narrowedHalf(add(end, gap)));
    store(w, REPEAT_ENDS + 2 * i, narrowedHalf(add(end, add(gap, len))));
    store(w, REPEAT_PRICE + 4 * i, add(repeat, shl(lookUp(d, w, ROUGH_MATCH_LEN, len), LINK_BITS)));
  }
}

/** The first match on the cheapest way, and above it the price, less that for nothing but literals */
export function chooseWay<R extends Exact<boolean>>(
  d: D,
  r: Job,
  count: Place,
  floor: Place,
  to: Place,
  isExact: boolean,
  repeats: R,
): i32 {
  "use noinline";
  const { w, prefix, origin, firstLiteral } = r,
    literal = r.literal << (LINK_BITS - 2),
    even = isExact ? to : floor;
  check(w.length >= WORK);
  let left = mul(sub(all(d, to - even), iota(d, 0)), all(d, literal));
  for (let at = even; at < to + 128; at += 8) {
    store(w, REST + 4 * at, and(left, all(d, -1 << LINK_BITS)));
    left = sub(left, all(d, 8 * literal));
  }
  for (let at = even - 1, sum = 0; at >= floor; at--)
    store32(w, REST + 4 * at, (sum = (sum + load32(w, ROUGH_LITERALS + 4 * prefix[origin + at])) >>> 0));
  priceAll(d, r, count, repeats);
  findLast(d, w, count, ENDS, LAST);
  if (repeats) findLast(d, w, count, REPEAT_ENDS, REPEAT_LAST);

  const restAt = (list: List, i: Place): i32 => signed32(w, REST + 4 * load16(w, list + 2 * i));
  let cheapest: i32 = NONE;
  store32(w, BEFORE, NONE);
  for (let i: Place = 0; i < count; i++) {
    const last = 4 * load16(w, LAST + 2 * i),
      rest = restAt(ENDS, i);
    let best = Math.min((signed32(w, BEFORE + last) + rest) | 0, signed32(w, INSIDE + last), signed32(w, INSIDE + last + 4));
    if (repeats) {
      const other = 4 * load16(w, REPEAT_LAST + 2 * i),
        more = signed32(w, REPEAT_PRICE + 4 * i) + rest - restAt(REPEAT_STARTS, i);
      best = Math.min(best, (Math.min((signed32(w, BEFORE + other) + restAt(REPEAT_ENDS, i)) | 0, signed32(w, INSIDE + other)) + more) | 0);
    }
    const price = ((best & (-1 << LINK_BITS)) + signed32(w, OWN + 4 * i)) | 0;
    cheapest = Math.min(cheapest, (price - restAt(STARTS, i) + firstLiteral) | 0);
    store16(w, NEXT + 2 * i, best & 0xffff);
    store32(w, INSIDE + 4 * i, price >>> 0);
    store32(w, BEFORE + 4 * i + 4, cheapest >>> 0);
  }
  return cheapest;
}
