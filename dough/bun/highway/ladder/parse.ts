"use dough";
// The cheapest ways through the matches
import {
  add,
  and,
  at128,
  blend32,
  check,
  choose,
  gtSigned,
  int,
  isInside,
  join,
  lane,
  load16,
  load32,
  loadSplat32,
  low,
  min32,
} from "dough";
import { minSigned32, permute32, pick32, shr, splat32, store, store16, store32, sub, topBits32, u32x4, withLane, xor } from "dough";
import { all, bitsOfMask, iota, lowest, signed32, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { matchLen, olderMatchLen } from "./bytes.ts";
import {
  AFTER,
  AHEAD,
  ALARMS,
  ARRIVALS,
  BIAS,
  DEAREST,
  LEEWAY,
  LITERAL_PRICES,
  LONGEST,
  LONGEST_AT,
  MATCH_PRICES,
  NEAR,
} from "./layout.ts";
import { NEAR_PRICES, NEVER, NODES, OFFERS, OFFSET_PRICES, ONE_MORE_LITERAL, PATH, PLACE, SPAN, TAGS, WAY_DISTANCES } from "./layout.ts";
import { WAY_ENDS, WAY_STARTS, WORK } from "./layout.ts";
import type { Job, Place, Position } from "./layout.ts";
import { TAG_BITS } from "./prices.ts";
import { write } from "./writer.ts";

/** One that is long enough to be taken right away, and where the parser has stopped */
export const taken = { len: 0 as Position, distance: 0 as Position, at: 0 as Place };

function offerLong(d: D, w: Uint8Array, at: Place, len: u8, price: u32): void {
  check(w.length >= WORK && len > NEAR);
  const arrivals = ARRIVALS + 4 * at,
    base = all(d, price);
  if ((price + load32(w, MATCH_PRICES + 4 * len)) >>> 0 >= load32(w, arrivals + 4 * len)) return;
  const offer = (from: u8): void =>
    store(w, arrivals + 4 * from, min32(words(d, w, arrivals + 4 * from), add(words(d, w, MATCH_PRICES + 4 * from), base)));
  for (let from = NEAR + 1; from + 8 <= len; from += 8) offer(from);
  offer(len - 7);
}

/** How many positions on a match starts that goes further than those so far, which end after `reach` */
function quietFor(d: D, w: Uint8Array, at: Place, reach: u8, most: u8): Int<1, 271> {
  check(w.length >= WORK);
  let left = sub(all(d, reach), iota(d, 1)),
    skipped = 1;
  for (; skipped < most; skipped += 16) {
    const lens = LONGEST_AT + 4 * (at + skipped);
    const further =
      bitsOfMask(gtSigned(words(d, w, lens), left)) | (bitsOfMask(gtSigned(words(d, w, lens + 32), sub(left, all(d, 8)))) << 8);
    if (further !== 0) return skipped + lowest(further);
    left = sub(left, all(d, 16));
  }
  return skipped;
}

/** Whether the match is worth taking that starts here, be it repeated or the longest that is offered */
function takes(d: D, r: Job, at: Place, len: u8, repeatedLen: u8, repeated: u32): boolean {
  "use noinline";
  const w = r.w,
    position = r.origin + at;
  check(w.length >= WORK);
  let kind = 0;
  while (kind < 2 && w[OFFERS + 4 * (SPAN * kind + at) + 1] !== len) kind++;
  const distance = repeatedLen + 2 >= len ? repeated : -load32(w, NODES + 32 * at + 20 + 4 * kind) >>> 0;
  const whole = Math.max(matchLen(d, r, position, distance, r.end), 4),
    recent = -load32(w, NODES + 32 * at + 4) >>> 0;
  // A literal and a repeat may go as far.
  const followsMatch = load32(w, NODES + 32 * at) === 0;
  if (followsMatch && matchLen(d, r, position, recent, 1) === 0 && matchLen(d, r, position + 1, recent, whole) + 3 >= whole) return false;
  taken.len = whole;
  taken.distance = distance;
  taken.at = at;
  return true;
}

/** Finds the cheapest ways from `from` to all positions up to `to`, or up to a long match. */
export function parse<C extends Exact<Int<1, 3>>, O extends Exact<boolean>>(
  d: D,
  r: Job,
  from: Place,
  to: Place,
  state: u32x4,
  classes: C,
  hasOlder: O,
): void {
  "use noinline";
  const FIRST_PRICE = 1 << 24,
    { w, prefix, older, origin, niceLen } = r,
    narrow = at128(d);
  check(w.length >= WORK);
  const never = splat32(narrow, NEVER),
    onwards = join(d, u32x4(1, 2, 3, 4), u32x4(5, 6, 7, 0));
  for (let i = from; i < to + AHEAD; i += 8) store(w, ARRIVALS + 4 * Math.min(i, to + AHEAD - 8), all(d, NEVER));
  store(w, NODES + 32 * from, state);
  // The cheapest matches that end 3 to 18, 1 and 2 positions on
  let near = all(d, NEVER),
    far = near,
    inOne = never,
    inTwo = never;
  let price = splat32(narrow, FIRST_PRICE),
    literalPrice = price,
    matchPrice = never,
    literalState = state,
    matchState = state;
  // What can be repeated, after the distance of the match that ends here
  let repeats = withLane(lane(state, 0) !== 0 ? state : pick32(state, 1, 2, 3, 3), 0, 0x80000000),
    at: Place = from;
  const arrive = (byMatch: u32x4, byLiteral: u32x4): void => {
    "use inline";
    const tag = lane(byMatch, 0);
    matchState = low(permute32(d, words(d, w, NODES + 32 * ((at - ((tag >>> 3) & LONGEST)) & PLACE)), words(d, w, AFTER + 32 * (tag & 7))));
    const isMatch = gtSigned(byLiteral, byMatch);
    store(w, NODES + 32 * at, choose(isMatch, matchState, literalState));
    repeats = choose(isMatch, pick32(matchState, 1, 2, 3, 3), literalState);
    store16(w, TAGS + 2 * at, tag & 0xffff);
    literalPrice = byLiteral;
    matchPrice = and(byMatch, splat32(narrow, (-1 << TAG_BITS) >>> 0));
    price = minSigned32(matchPrice, literalPrice);
  };
  const step = (literal: u8): void => {
    "use inline";
    const byMatch = inOne,
      turned = permute32(d, far, onwards),
      literals = Math.min(lane(literalState, 0), 63);
    inOne = inTwo;
    inTwo = pick32(low(near), 0, 0, 0, 0);
    near = blend32(d, permute32(d, near, onwards), turned, 0x80);
    far = blend32(d, turned, loadSplat32(d, w, ARRIVALS + 4 * (at + NEAR + 1)), 0x80);
    const more = add(literalPrice, loadSplat32(narrow, w, ONE_MORE_LITERAL + 4 * literals)),
      anew = add(matchPrice, loadSplat32(narrow, w, ONE_MORE_LITERAL));
    const isAnew = gtSigned(more, add(anew, loadSplat32(narrow, w, LEEWAY + 4 * literals)));
    literalState = add(choose(isAnew, matchState, literalState), u32x4(1, 0, 0, 0));
    at = (at + 1) & PLACE;
    arrive(
      byMatch,
      minSigned32(add(choose(isAnew, anew, more), loadSplat32(narrow, w, LITERAL_PRICES + 4 * literal)), splat32(narrow, DEAREST)),
    );
  };
  const wordAt = (position: int): u32 => {
    "use inline";
    if (hasOlder && position <= -4) return load32(older, older.length + position);
    const inside = hasOlder ? Math.max(position, 0) : position;
    check(isInside(inside, prefix.length - 3));
    return load32(prefix, inside);
  };
  const offered = (kind: Int<0, 2>, half: Int<0, 32>): u32x8 => {
    "use inline";
    const offer = OFFERS + 4 * (SPAN * kind + at);
    return add(words(d, w, load16(w, offer + 2) + half), loadSplat32(d, w, OFFSET_PRICES + 128 * kind - 4 * BIAS + 4 * w[offer]));
  };
  taken.len = 0;
  taken.at = to;
  for (const last = Math.min(to, prefix.length - 3 - origin); at < last;) {
    let a = offered(0, 0),
      b = offered(0, 32);
    for (const kind of [1, 2] as const) {
      if (kind >= classes) break;
      a = min32(a, offered(kind, 0));
      b = min32(b, offered(kind, 32));
    }
    const both = join(d, price, price),
      before = origin + at - 1;
    near = min32(near, add(a, both));
    far = min32(far, add(b, both));
    check(isInside(before, prefix.length - 3));
    const repeated = u32x4(
      0,
      wordAt(before + (lane(repeats, 1) | 0)),
      wordAt(before + (lane(repeats, 2) | 0)),
      wordAt(before + (lane(repeats, 3) | 0)),
    );
    // Further into a run of literals, what could have been repeated a byte earlier was.
    const isFurther = gtSigned(pick32(repeats, 0, 0, 0, 0), splat32(narrow, 1));
    const differ = shr(add(xor(repeated, loadSplat32(narrow, prefix, before)), isFurther), 8);
    const limits = blend32(narrow, splat32(narrow, 1), loadSplat32(narrow, w, ALARMS + 4 * at), 1);
    const hits = int(topBits32(gtSigned(limits, blend32(narrow, differ, repeats, 1))) & 15n);
    if (hits === 0) {
      step(prefix[before + 1]);
      continue;
    }

    // There are long matches or repeats.
    const sofar = lane(price, 0),
      followsMatch = load32(w, NODES + 32 * at) === 0 ? 1 : 0,
      len = w[LONGEST_AT + 4 * at];
    let repeatedLen: u8 = 0,
      repeatedDistance: u32 = 0;
    for (const number of [0, 1, 2] as const) {
      if ((((hits >> 1) & (7 >> followsMatch)) >> number) % 2 === 0) continue;
      const distance = -lane(repeats, number + 1) >>> 0;
      const some = matchLen(d, r, before + 1, distance, LONGEST) & 255;
      const base = (sofar + (load32(w, OFFSET_PRICES + 4 * ((number + 1) >> 1)) | (4 + number + followsMatch))) >>> 0,
        row = NEAR_PRICES + 64 * (1 + Math.min(some, NEAR));
      near = min32(near, add(words(d, w, row), all(d, base)));
      far = min32(far, add(words(d, w, row + 32), all(d, base)));
      if (some <= NEAR) continue;
      offerLong(d, w, at, some, base);
      if (some <= repeatedLen) continue;
      repeatedLen = some;
      repeatedDistance = distance;
    }
    if (Math.max(len, repeatedLen) >= niceLen) {
      if (takes(d, r, at, len, repeatedLen, repeatedDistance)) return;
      step(prefix[before + 1]);
      continue;
    }
    for (let kind = 0; kind < classes; kind++) {
      const offer = OFFERS + 4 * (SPAN * kind + at);
      if (load16(w, offer + 2) === NEAR_PRICES)
        offerLong(d, w, at, w[offer + 1], (sofar + load32(w, OFFSET_PRICES + 128 * kind - 4 * BIAS + 4 * w[offer])) >>> 0);
    }
    // Within a match, little happens until it ends, or one starts that goes further than those so far.
    if (followsMatch !== 0 && at !== from) {
      const most = matchLen(d, r, before + 1, -lane(repeats, 0) >>> 0, Math.min(LONGEST, to - at)) & 255;
      const spared = most >= len ? 2 : r.caution;
      if (most >= 2 * spared + 2) {
        const skipped = Math.min(quietFor(d, w, at, Math.max(len, most), most), most - spared),
          arrivals = ARRIVALS + 4 * at;
        store32(w, arrivals + 4, lane(inOne, 0));
        store32(w, arrivals + 8, lane(inTwo, 0));
        store(w, arrivals + 12, near);
        store(w, arrivals + 44, far);
        if (load32(w, arrivals + 4 * skipped) < DEAREST) {
          at = (at + skipped) & PLACE;
          inOne = loadSplat32(narrow, w, ARRIVALS + 4 * at + 4);
          inTwo = loadSplat32(narrow, w, ARRIVALS + 4 * at + 8);
          near = words(d, w, ARRIVALS + 4 * at + 12);
          far = words(d, w, ARRIVALS + 4 * at + 44);
          arrive(loadSplat32(narrow, w, ARRIVALS + 4 * at), never);
          continue;
        }
      }
    }
    step(prefix[before + 1]);
  }
  while (at < to) step(prefix[origin + at]);

  // Where long runs of literals are unheard of, they do not survive until they pay off.
  const whole = (lane(price, 0) - FIRST_PRICE) >>> 0;
  if (whole <= (to - from) * r.cheapestLiteral) return;
  let sum = 0;
  for (let i = from; i < to; i++) sum += load32(w, LITERAL_PRICES + 4 * prefix[origin + i]);
  if (sum >>> 0 < whole) store32(w, NODES + 32 * to, (to - from) >>> 0);
}

/** Writes the matches on the cheapest way to `to` that end until `sure`. Where to go on */
export function retrace(d: D, r: Job, from: Place, to: Place, sure: Place): Position {
  "use noinline";
  const { w, prefix, origin } = r;
  check(w.length >= WORK);
  let first: Int<0, 1023> = PATH,
    end: Int<0, 1024> = PATH,
    firm = sure;
  for (let at = to; at - from > load32(w, NODES + 32 * at);) {
    const distance = -load32(w, NODES + 32 * at + 4) >>> 0;
    at = (at - load32(w, NODES + 32 * at)) & PLACE;
    if (at > firm) end--;
    first = (first - 1) & 1023;
    store32(w, WAY_ENDS + 4 * first, at);
    store32(w, WAY_DISTANCES + 4 * first, distance);
    at = (at - ((load16(w, TAGS + 2 * at) >> 3) & LONGEST)) & PLACE;
    store32(w, WAY_STARTS + 4 * first, at);
    const position = origin + at;
    const isWrong =
      distance > position
        ? olderMatchLen(d, r, position, distance, 3) !== 3
        : (load32(prefix, position) ^ load32(prefix, position - distance)) << 8 !== 0;
    if (isWrong) end = Math.max(end, ++first);
  }
  if (end !== PATH) {
    firm = Math.min(firm, signed32(w, WAY_STARTS + 4 * end));
    if (firm === from) end++;
  }
  write(d, r, origin, WAY_STARTS + 4 * first, WAY_ENDS + 4 * first, WAY_DISTANCES + 4 * first, end - first, 1);
  return Math.max(origin + firm, r.anchor);
}
