"use dough";
// The cheapest way through all that has been found, by what each symbol is likely to take
import {
  add,
  and,
  as32,
  as64,
  as8,
  bitOf,
  check,
  choose,
  ctz64,
  either,
  eq,
  floatBits,
  gtSigned,
  lane,
  load,
  load16,
  load32,
  max32,
} from "dough";
import { min32, mul, or, permute32, pick32, requires, shl, shr, shuffle, simd128, slide, splat32, store, store16, store32 } from "dough";
import { sub, subSaturated, topBits32, u8x16, withAvx2, xor, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { endOfMatch } from "./comparing.ts";
import { BEFORE, EACH, LONGEST, PAINTED } from "./ladder.ts";
import type { Repeats } from "./packer.ts";
import { KIND_BITS, MOST_RUN, NEAR, NEVER, OF_FAR, OF_LENGTH, OF_LITERAL, OF_REPEAT, OF_RUN, PER_ROW, ROW_OF, ROWS } from "./tariff.ts";
import { priceLongRuns, TAG_BITS, TARIFF } from "./tariff.ts";
import { BATCH, TAKEN_FARS, TAKEN_SPANS, WORK } from "./work.ts";

/** For each position: the cheapest match that ends there */
const ARRIVALS = TARIFF;
/** Its tag, and above that where the last match ends on the cheapest way */
const RECORDS = ARRIVALS + EACH;
/** The latest distances after it */
const MATCHED = RECORDS + EACH;
/** Whether to take a closer look after a match (1) or in any case (2), and above that the length of the longest match */
export const MARKS = MATCHED + 4 * EACH;
export const HAS_WORDS = 4;
/** For each class: where the price of the distance is, the length, and where its row is in `LIMITS` */
const OFFERS = MARKS + EACH;
/** The distance for each class, and one that is close to the latest ones */
const FOUND = OFFERS + 3 * EACH;
/** By length: what bars the longer ones */
const LIMITS = FOUND + 4 * EACH;
/** Up to four words, each with how long it comes out (6 bits), how long it is (5 bits) and where. The last has 0 behind it. */
export const WORDS = LIMITS + PER_ROW * (NEAR + 1);
/** By kind, and once more for Brotli: which bytes of the latest distances and of what has been found make the latest distances then */
const AFTER = WORDS + 4 * EACH;
const PATH = AFTER + 1024;
const MOST_PATH = 1024;
/** Of a match that is taken right away: the length and the kind. And up to where the way has been settled. */
const LONG = PATH + 8 * MOST_PATH;
const SETTLED = LONG + 8;
/** What it takes to get to a position if a literal is last, or a match. Where the last match ends, above 8 times the number of literals since, for the former and for the cheaper. */
const BY_LITERAL = SETTLED + 8;
const BY_MATCH = BY_LITERAL + 4;
const LITERALS = BY_MATCH + 4;
const BEST = LITERALS + 4;
/** Whether there is no other reason to linger */
const IS_MARKED = BEST + 4;
/** What has been taken in a batch */
export const ALL_SPANS = IS_MARKED + 4;
export const ALL_FARS = ALL_SPANS + 4 * BATCH;
export const THOROUGH = ALL_FARS + 16 * 16384 + 64;
/** Above a distance that is that of a word: how long the word is */
export const WORD_SHIFT = 26;
const DEAREST = 3 << 28;
const FIRST_PRICE = 1 << 24;
const TAG = (1 << TAG_BITS) - 1;
/** What ends so close to the end of a step is thought over. */
const MARGIN = 14;

/** The first three are the classes. */
const enum Kind {
  Close = 3,
  Repeat,
  Word = 8,
}

const NUMBERS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) NUMBERS[i] = i;
/** From 3 more than the last distance down */
const CLOSE_CODES: Inline<Uint8Array, 8> = new Uint8Array([9, 7, 5, 0, 4, 6, 8, 0]);

type Position = Int<1, 8704>;

let shared = new Uint8Array(0);

/** Streams take turns with it. */
export function roomToThink(): View<Uint8Array> {
  if (shared.length > 0) return shared;
  shared = new Uint8Array(THOROUGH);
  for (let i = 0; i < 16 * (NEAR + 1); i++) store32(shared, LIMITS + 4 * i, (i & 15) + 2 > i >> 4 ? NEVER : 0);
  for (let i = 0; i < 1024; i++) {
    const kind = (i >> 5) & 15,
      place = (i >> 2) & 3;
    const age = kind < Kind.Repeat ? 4 : kind < Kind.Word ? kind - Kind.Repeat : 0;
    const old = age === 0 || (i < 512 && place > age) ? place : place > 0 ? place - 1 : age;
    shared[AFTER + i] = (i & 16) === 0 ? (old > 3 ? 128 : 4 * old + (i & 3)) : old > 3 ? 4 * (kind & 3) + (i & 3) : 128;
  }
  priceLongRuns(shared);
  return shared;
}

export class Way implements Value {
  constructor(
    readonly from: Position,
    /** No more than 1152 further, so that prices fit */
    readonly to: Position,
    /** Whether it has to end there */
    readonly isFirm: boolean,
    /** How far matches may go */
    readonly limit: Position,
    readonly run: int,
    readonly repeats: Repeats,
    /** How far back it may go from position 0, and at most */
    readonly behind: int,
    readonly window: u32,
    /** The same for where words are */
    readonly streamed: int,
    readonly reach: int,
    readonly depth: Int<0, 2>,
  ) {}

  /** What is so long is taken right away. */
  get nice(): u8 {
    return this.depth === 0 ? 128 : LONGEST;
  }

  /** How far from the end of a match a better one may start */
  get caution(): u8 {
    return this.depth === 0 ? 3 : 8 * this.depth;
  }
}

/** Makes offers of the matches at all positions that they cover. */
export function spread<W extends Width>(d: Cpu<W>, room: Uint8Array, from: Position, last: Position): void {
  "use noinline";
  check(room.length >= THOROUGH);
  const more = withAvx2(d);
  const all = (x: u32): U32<W> => splat32(d, x);
  const none = all(0);
  const lanes = d.bytes >> 2;
  const numbers = load(d, NUMBERS, 0);
  const steps = shl(add(numbers, all(1)), 24);
  // So that what `zipLow` and `zipHigh` make is in order
  const order = add(mul(and(numbers, all(3)), all(d.bytes >> 4)), shr(numbers, 2));
  const shorter = (keys: U32<W>, by: U32<W>): U32<W> => as32(subSaturated(as8(keys), as8(by)));
  const later = (keys: U32<W>, by: 1 | 2 | 4 | 8): U32<W> =>
    more === null
      ? shorter(as32(slide(as8(none), as8(keys), 16 - 4 * by)), all(by << 24))
      : shorter(permute32(more, keys, sub(numbers, all(by))), or(all(by << 24), shl(gtSigned(all(by), numbers), 24)));
  const carry = (kind: Int<0, 2>, at: Int<0, 9000>, before: U32<W>): U32<W> => {
    let keys = as32(load(d, room, PAINTED + EACH * kind + 4 * at));
    keys = max32(keys, later(keys, 1));
    keys = max32(keys, later(keys, 2));
    if (d.bytes > 16) keys = max32(keys, later(keys, 4));
    if (d.bytes > 32) keys = max32(keys, later(keys, 8));
    keys = max32(keys, shorter(more === null ? pick32(before, 3, 3, 3, 3) : permute32(more, before, all(lanes - 1)), steps));
    const code = and(add(shr(floatBits(sub(all(3), or(keys, all(0xff000000)))), 20), all(8)), all(252));
    const length = shr(keys, 24);
    store(room, OFFERS + EACH * kind + 4 * at, or(or(code, shl(length, 8)), shl(min32(length, all(NEAR)), 22)));
    return keys;
  };
  let near = none,
    middle = none,
    far = none;
  for (let at = Math.max(from - BEFORE, 0); at < last + 16; at += lanes) {
    const painted = (kind: Int<0, 2>): U32<W> => as32(load(d, room, PAINTED + EACH * kind + 4 * at));
    const fresh = max32(max32(painted(0), painted(1)), painted(2));
    near = carry(0, at, near);
    middle = carry(1, at, middle);
    far = carry(2, at, far);
    const longest = shr(max32(max32(near, middle), far), 24);
    store(room, MARKS + 4 * at, sub(sub(shl(longest, 8), gtSigned(longest, all(NEAR))), gtSigned(shr(fresh, 24), all(NEAR))));
    const distance = (keys: U32<W>): U32<W> => sub(none, or(more === null ? keys : permute32(more, keys, order), all(0xff000000)));
    const low = as64(zipLow(distance(near), distance(middle))),
      high = as64(zipHigh(distance(near), distance(middle)));
    const lastLow = as64(zipLow(distance(far), none)),
      lastHigh = as64(zipHigh(distance(far), none));
    store(room, FOUND + 16 * at, zipLow(low, lastLow));
    store(room, FOUND + 16 * at + d.bytes, zipHigh(low, lastLow));
    store(room, FOUND + 16 * at + 2 * d.bytes, zipLow(high, lastHigh));
    store(room, FOUND + 16 * at + 3 * d.bytes, zipHigh(high, lastHigh));
  }
}

function distancePrice(room: Uint8Array, far: u32): u32 {
  requires(room.length >= THOROUGH);
  const top = 31 - Math.clz32((far + 3) >>> 0);
  return load32(room, OF_FAR + 4 * ((2 * top + (((far + 3) >>> ((top - 1) & 31)) & 1)) & 63));
}

/** The latest distances after the match that has the tag. Both positions are times 16. */
function settle<B extends Exact<boolean>>(
  isBrotli: B,
  room: Uint8Array,
  at: Int<0, 0x3fff0>,
  source: Int<0, 0x3fff0>,
  kind: Int<0, 15>,
): void {
  "use inline";
  requires(room.length >= THOROUGH);
  const small = simd128();
  const how = AFTER + (isBrotli ? 512 : 0) + 32 * kind;
  const old = load(small, room, MATCHED + 16 * (load16(room, RECORDS + (source >> 2) + 2) & 0x3fff));
  store(
    room,
    MATCHED + at,
    or(shuffle(old, load(small, room, how)), shuffle(load(small, room, FOUND + source), load(small, room, how + 16))),
  );
}

function offerLong<W extends Width>(d: Cpu<W>, room: Uint8Array, at: Position, length: u8, price: u32): void {
  "use inline";
  requires(room.length >= THOROUGH);
  if (price + load32(room, OF_LENGTH + 4 * length) >= load32(room, ARRIVALS + 4 * (at + length))) return;
  for (let some = NEAR + 1; some <= length; some += d.bytes >> 2) {
    const barred = as32(load(d, room, LIMITS + PER_ROW * Math.min(length - some + 2, NEAR)));
    const now = add(add(as32(load(d, room, OF_LENGTH + 4 * some)), splat32(d, price)), barred);
    store(room, ARRIVALS + 4 * (at + some), min32(as32(load(d, room, ARRIVALS + 4 * (at + some))), now));
  }
}

/** For positions with long matches, repeats or words. It says where to go on, or -1 if there is a match to be taken right away. */
function linger<W extends Width, B extends Exact<boolean>>(
  d: Cpu<W>,
  isBrotli: B,
  bytes: Uint8Array,
  base: usize,
  room: Uint8Array,
  way: Way,
  first: Position,
  at: Position,
  mayRepeat: boolean,
): Int<-1, 8704> {
  "use inline";
  requires(room.length >= THOROUGH);
  check(base + way.limit <= bytes.length && base + at + 4 <= bytes.length);
  const here = base + at,
    end = base + way.limit;
  const reach = Math.min(way.behind + at, way.window);
  const price = Math.min(load32(room, BY_LITERAL), load32(room, BY_MATCH));
  const run = load16(room, BEST) & 0x3ff8;
  const row = ROWS + load16(room, ROW_OF + (isBrotli ? run : 0));
  const latest = MATCHED + 16 * (load16(room, BEST + 2) & 0x3fff);
  const lengthOf = (from: usize, far: u32, most: u16): u16 => (endOfMatch(d, bytes, from, Math.min(end, from + most), far) - from) & 0xffff;
  let repeated = 0,
    repeatedKind = 0;
  const offer = (far: u32, kind: Int<0, 15>, added: u32): void => {
    const length = lengthOf(here, far, LONGEST) & 255;
    const isImplied = isBrotli && kind === Kind.Repeat;
    const sum = splat32(d, (price + kind + (isImplied ? 0 : added)) >>> 0);
    for (let i = 0; i < PER_ROW; i += d.bytes) {
      const now = add(
        as32(load(d, room, row + (isImplied ? PER_ROW : 0) + i)),
        as32(load(d, room, LIMITS + PER_ROW * Math.min(length, NEAR) + i)),
      );
      store(room, ARRIVALS + 4 * at + 8 + i, min32(as32(load(d, room, ARRIVALS + 4 * at + 8 + i)), add(now, sum)));
    }
    if (length <= NEAR) return;
    offerLong(d, room, at, length, (price + kind + added) >>> 0);
    if (length <= repeated) return;
    repeated = length;
    repeatedKind = kind;
  };
  const four = load32(bytes, here);
  const isAlike = (far: int): boolean =>
    far > 0 && far <= reach && far <= here && ((four ^ load32(bytes, here - far)) & (isBrotli ? 0xffff : 0xffffff)) === 0;
  for (let age = run === 0 ? 1 : 0; mayRepeat && age < (isBrotli ? 4 : 3); age++) {
    const far = load32(room, latest + 4 * age);
    if (isAlike(far)) offer(far, Kind.Repeat + age, load32(room, OF_REPEAT + 4 * (isBrotli || run > 0 ? age : age - 1)));
  }
  if (isBrotli && mayRepeat) {
    let best = 1,
      code = 0;
    for (let i = 0; i < 15; i++) {
      const far = load32(room, latest + 4 * (i >> 3)) + 3 - (i & 7);
      if (CLOSE_CODES[i & 7] === 0 || !isAlike(far)) continue;
      const length = lengthOf(here, far >>> 0, LONGEST);
      if (length <= best) continue;
      best = length;
      code = 6 * (i >> 3) + CLOSE_CODES[i & 7];
      store32(room, FOUND + 16 * at + 12, far >>> 0);
    }
    if (code > 0) offer(load32(room, FOUND + 16 * at + 12), Kind.Close, load32(room, OF_REPEAT + 4 * (code & 15)));
  }
  for (let i = 0; isBrotli && room[MARKS + 4 * at] >= HAS_WORDS && i < 4; i++) {
    const it = load32(room, WORDS + 16 * at + 4 * i);
    if (it === 0) break;
    const length = (it >> 6) & 31,
      to = ARRIVALS + 4 * (at + (it & 63));
    const far = (Math.min(way.streamed + at, way.reach) + 1 + (it >>> 11)) >>> 0;
    const ofLength = load32(room, length > NEAR ? OF_LENGTH + 4 * length : row + 4 * Math.max(length - 2, 0)) & ~TAG;
    store32(
      room,
      to,
      Math.min(load32(room, to), (price + ofLength + distancePrice(room, far) + ((it & 63) << KIND_BITS) + Kind.Word) >>> 0),
    );
  }
  const longest = room[MARKS + 4 * at + 1];
  if (Math.max(longest, repeated) >= LONGEST >> 2) {
    let kind = 0;
    while (kind < 2 && room[OFFERS + EACH * kind + 4 * at + 1] !== longest) kind++;
    if (repeated + 2 >= longest) kind = repeatedKind;
    const far = load32(room, kind < Kind.Repeat ? FOUND + 16 * at + 4 * kind : latest + 4 * (kind & 3));
    const whole = lengthOf(here, far, BATCH + 1024),
      last = load32(room, latest);
    if (whole >= way.nice) {
      // A literal and a repeat may go as far.
      if (run === 0 && last <= reach && lengthOf(here, last, 1) === 0 && lengthOf(here + 1, last, whole) + 3 >= whole) return at;
      store32(room, LONG, whole >>> 0);
      store32(room, LONG + 4, kind);
      return -1;
    }
  }
  for (let kind = 0; longest > NEAR && kind < 3; kind++) {
    const it = OFFERS + EACH * kind + 4 * at;
    if (room[it + 1] > NEAR) offerLong(d, room, at, room[it + 1], (price + load32(room, OF_FAR + 256 * kind + room[it])) >>> 0);
  }
  if (run > 0 || at === first) return at;
  // Within a match, little happens until it ends, or one starts that goes further than those so far.
  const most = load32(room, latest) > reach ? 0 : lengthOf(here, load32(room, latest), Math.min(LONGEST, way.to - at) & 255);
  const spared = most >= longest ? 2 : way.caution;
  if (most < 2 * spared + 2) return at;
  let skipped = 1;
  for (; skipped < most && skipped <= LONGEST; skipped += d.bytes >> 2) {
    const left = sub(splat32(d, (Math.max(longest, most) - skipped) >>> 0), load(d, NUMBERS, 0));
    const further = topBits32(gtSigned(shr(as32(load(d, room, MARKS + 4 * (at + skipped))), 8), left));
    if (further === 0n) continue;
    skipped += ctz64(further) & 15;
    break;
  }
  const next = Math.min(at + Math.min(skipped, most - spared), way.to);
  return load32(room, ARRIVALS + 4 * next) < DEAREST ? next : at;
}

/** A part of the prices for what ends 2 to 17 positions on, with what has been found */
function lowered<W extends Width>(
  d: Cpu<W>,
  room: Uint8Array,
  at: Int<0, 16383>,
  part: Int<0, 3>,
  prices: U32<W>,
  ofLength: U32<W>,
): U32<W> {
  "use inline";
  requires(room.length >= THOROUGH);
  const offer = (kind: Int<0, 2>): U32<W> => {
    const it = OFFERS + EACH * kind + 4 * at;
    return add(
      as32(load(d, room, LIMITS + load16(room, it + 2) + d.bytes * part)),
      splat32(d, load32(room, OF_FAR + 256 * kind + room[it])),
    );
  };
  return min32(prices, add(min32(min32(offer(0), offer(1)), offer(2)), ofLength));
}

/** Goes on until there is something to linger over, or `to`. It says where that is. */
function stroll<W extends Width, B extends Exact<boolean>>(
  d: Cpu<W>,
  isBrotli: B,
  bytes: Uint8Array,
  base: usize,
  room: Uint8Array,
  from: Position,
  to: Position,
): Int<0, 16383> {
  "use noinline";
  requires(room.length >= THOROUGH);
  const more = withAvx2(d);
  const small = simd128();
  const all = (x: u32): U32<W> => splat32(d, x);
  const turn = add(load(d, NUMBERS, 0), all(1));
  const top = eq(turn, all(d.bytes >> 2));
  /** All but the first lane of one, and the first of the other */
  const advance = (v: U32<W>, next: U32<W>): U32<W> =>
    more === null ? as32(slide(as8(v), as8(next), 4)) : choose(top, permute32(more, next, turn), permute32(more, v, turn));
  const refill = (v: U32<W>, next: U32<W>): U32<W> =>
    more === null ? as32(slide(as8(v), as8(next), 4)) : choose(top, next, permute32(more, v, turn));
  const part = (at: Int<0, 4000000>, which: Int<0, 3>): U32<W> => as32(load(d, room, at + d.bytes * which));
  const ofFirst = load32(room, OF_RUN);
  const usualA = part(ROWS, 0),
    usualB = part(ROWS, 1),
    usualC = part(ROWS, 2),
    usualE = part(ROWS, 3);
  // The cheapest matches that end 2 to 17 positions on, and 1
  let a = part(ARRIVALS + 4 * from + 8, 0),
    b = part(ARRIVALS + 4 * from + 8, 1),
    c = part(ARRIVALS + 4 * from + 8, 2),
    e = part(ARRIVALS + 4 * from + 8, 3);
  let earlier = all(load32(room, ARRIVALS + 4 * from + 4));
  let byLiteral = load32(room, BY_LITERAL),
    byMatch = load32(room, BY_MATCH),
    literals = load32(room, LITERALS),
    best = literals;
  const end = base + to - 1;
  check(end + 32 <= bytes.length);
  let at: Int<0, 16383> = from;
  for (let before: int = base + from; ; before++) {
    const tagged = lane(earlier, 0);
    const next = all(load32(room, ARRIVALS + 4 * (at + NEAR + 1)));
    earlier = a;
    a = d.bytes === 64 ? refill(a, next) : advance(a, b);
    if (d.bytes < 64) b = d.bytes === 32 ? refill(b, next) : advance(b, c);
    if (d.bytes < 32) c = advance(c, e);
    if (d.bytes < 32) e = refill(e, next);
    const longer = (byLiteral + load32(room, OF_RUN + (literals & 0x3ff8))) >>> 0,
      anew = (byMatch + ofFirst) >>> 0;
    const isAnew = longer > (anew + load32(room, OF_RUN + (literals & 0x3ff8) + 4)) >>> 0;
    literals = (either(isAnew, (at << 16) >>> 0, literals) + 8) >>> 0;
    byLiteral = (either(isAnew, anew, longer) + load32(room, OF_LITERAL + 4 * at)) >>> 0;
    at = (at + 1) & 0x3fff;
    settle(isBrotli, room, 16 * at, (16 * at - (tagged & 0xff0)) & 0x3fff0, tagged & 15);
    best = either(byLiteral > tagged, (at << 16) >>> 0, literals);
    store16(room, RECORDS + 4 * at, tagged & 0xffff);
    store16(room, RECORDS + 4 * at + 2, best >>> 16);
    byMatch = (tagged & ~TAG) >>> 0;
    if (before >= end) break;
    const run = best & 0x3ff8;
    const row = ROWS + load16(room, ROW_OF + run);
    const sofar = all(Math.min(byMatch, byLiteral));
    a = lowered(d, room, at, 0, a, add(isBrotli ? part(row, 0) : usualA, sofar));
    if (d.bytes < 64) b = lowered(d, room, at, 1, b, add(isBrotli ? part(row, 1) : usualB, sofar));
    if (d.bytes < 32) c = lowered(d, room, at, 2, c, add(isBrotli ? part(row, 2) : usualC, sofar));
    if (d.bytes < 32) e = lowered(d, room, at, 3, e, add(isBrotli ? part(row, 3) : usualE, sofar));
    const latest = MATCHED + ((best >>> 12) & 0x3fff0);
    const around = load32(bytes, before);
    // Further into a run of literals, what could have been repeated a byte earlier was.
    const isLater = bitOf(run > 8);
    const isAlike = (far: u32): boolean =>
      far > before || (((load32(bytes, before - far) ^ around) & (isBrotli ? 0xffffff : 0xffffffff)) - isLater) >>> 0 < 256;
    const last = load32(room, latest),
      second = load32(room, latest + 4);
    if (isAlike(either(run === 0, second, last)) || isAlike(second) || isAlike(load32(room, latest + 8))) break;
    if (isBrotli && isAlike(load32(room, latest + 12))) break;
    if (isBrotli) {
      if (last + 3 > before || second + 3 > before) break;
      const one = load(small, bytes, before - last - 3),
        other = load(small, bytes, before - second - 3);
      const apart = (v: u8x16): u32x4 => xor(as32(v), splat32(small, around));
      const four = u8x16(0, 1, 2, 3, 1, 2, 3, 4, 2, 3, 4, 5, 4, 5, 6, 7);
      const rest = or(
        shuffle(one, u8x16(5, 6, 7, 8, 6, 7, 8, 9, 128, 128, 128, 128, 128, 128, 128, 128)),
        shuffle(other, u8x16(128, 128, 128, 128, 128, 128, 128, 128, 5, 6, 7, 8, 6, 7, 8, 9)),
      );
      const least = min32(min32(apart(shuffle(one, four)), apart(shuffle(other, four))), apart(rest));
      if (topBits32(eq(shr(sub(least, splat32(small, isLater)), 8), splat32(small, 0))) !== 0n) break;
    }
    if (room[MARKS + 4 * at] + bitOf(run === 0) <= 1) continue;
    store32(room, IS_MARKED, 1);
    break;
  }
  store32(room, ARRIVALS + 4 * at + 4, lane(earlier, 0));
  store(room, ARRIVALS + 4 * at + 8, a);
  if (d.bytes < 64) store(room, ARRIVALS + 4 * at + 8 + d.bytes, b);
  if (d.bytes < 32) store(room, ARRIVALS + 4 * at + 40, c);
  if (d.bytes < 32) store(room, ARRIVALS + 4 * at + 56, e);
  store32(room, BY_LITERAL, byLiteral);
  store32(room, BY_MATCH, byMatch);
  store32(room, LITERALS, literals);
  store32(room, BEST, best);
  return at;
}

/** The cheapest ways from `from` to all positions up to the end, or to a long match. It says which that is. */
function parse<W extends Width, B extends Exact<boolean>>(
  d: Cpu<W>,
  isBrotli: B,
  bytes: Uint8Array,
  base: usize,
  room: Uint8Array,
  way: Way,
  from: Position,
  literals: Int<0, 63>,
): Position {
  "use noinline";
  requires(room.length >= THOROUGH);
  const to = way.to;
  for (let i = from; i <= to + LONGEST + 32; i += d.bytes >> 2) store(room, ARRIVALS + 4 * i, splat32(d, NEVER));
  store32(room, RECORDS + 4 * from, (from << 16) >>> 0);
  store32(room, LONG, 0);
  store32(room, BY_LITERAL, FIRST_PRICE);
  store32(room, BY_MATCH, NEVER);
  store32(room, LITERALS, ((from << 16) | (8 * literals)) >>> 0);
  store32(room, BEST, ((from << 16) | (8 * literals)) >>> 0);
  let hasLanded = true;
  for (let at = from; at < to;) {
    if (hasLanded) {
      const row = ROWS + load16(room, ROW_OF + (isBrotli ? load16(room, BEST) & 0x3ff8 : 0));
      const sofar = splat32(d, Math.min(load32(room, BY_LITERAL), load32(room, BY_MATCH)));
      for (let part = 0; part < 4 && d.bytes * part < PER_ROW; part++) {
        const ahead = ARRIVALS + 4 * at + 8 + d.bytes * part;
        store(room, ahead, lowered(d, room, at, part, as32(load(d, room, ahead)), add(as32(load(d, room, row + d.bytes * part)), sofar)));
      }
    }
    const next = linger(d, isBrotli, bytes, base, room, way, from, at, room[IS_MARKED] === 0);
    store32(room, IS_MARKED, 0);
    if (next < 0) return at;
    hasLanded = next > at;
    if (!hasLanded) {
      at = Math.min(Math.max(stroll(d, isBrotli, bytes, base, room, at, to), 1), to);
      continue;
    }
    at = Math.max(next, 1);
    const tagged = load32(room, ARRIVALS + 4 * at);
    settle(isBrotli, room, 16 * at, (16 * at - (tagged & 0xff0)) & 0x3fff0, tagged & 15);
    store32(room, RECORDS + 4 * at, ((tagged & TAG) | (at << 16)) >>> 0);
    store32(room, BY_LITERAL, NEVER);
    store32(room, BY_MATCH, (tagged & ~TAG) >>> 0);
    store32(room, BEST, (at << 16) >>> 0);
  }
  const price = Math.min(load32(room, BY_LITERAL), load32(room, BY_MATCH));
  // Where long runs of literals are unheard of, they do not survive until they pay off.
  if (price - FIRST_PRICE < (to - from) << (TAG_BITS + 4)) return to;
  let sum = 0;
  for (let i = from; i < to; i++) sum += load32(room, OF_LITERAL + 4 * i);
  if (sum < price - FIRST_PRICE) store32(room, RECORDS + 4 * to, (from << 16) >>> 0);
  return to;
}

/** Adds the matches on the cheapest way to `to` that end until `firm`. It says how many there are then. */
function retrace(
  room: Uint8Array,
  work: Uint8Array,
  way: Way,
  taken: Int<0, 4095>,
  from: Position,
  to: Position,
  firm: Position,
): Int<0, 4095> {
  requires(room.length >= THOROUGH && work.length >= WORK);
  let first = MOST_PATH,
    end = MOST_PATH;
  for (let at: int = to; first > 0;) {
    const stop = load16(room, RECORDS + 4 * (at & 0x3fff) + 2) & 0x3fff;
    if (stop <= from) break;
    const tag = load16(room, RECORDS + 4 * stop);
    const start = (stop - ((tag >> KIND_BITS) & 255)) & 0x3fff;
    let far = load32(room, MATCHED + 16 * stop);
    for (let i = 0; (tag & 15) === Kind.Word && i < 4; i++) {
      const it = load32(room, WORDS + 16 * start + 4 * i);
      if ((it & 63) !== stop - start) continue;
      far = ((Math.min(way.streamed + start, way.reach) + 1 + (it >>> 11)) | (((it >> 6) & 31) << WORD_SHIFT)) >>> 0;
      break;
    }
    first--;
    if (stop > firm) end = first;
    store32(room, PATH + 8 * first, ((start << 16) | stop) >>> 0);
    store32(room, PATH + 8 * first + 4, far);
    at = start;
  }
  let settled: int = firm;
  if (end < MOST_PATH) settled = Math.min(firm, load16(room, PATH + 8 * end + 2));
  if (end < MOST_PATH && settled === from) settled = load16(room, PATH + 8 * end++);
  store32(room, SETTLED, settled >>> 0);
  let count = taken;
  for (let i = first; i < end && count < 4095; i++, count++) {
    store32(work, TAKEN_SPANS + 4 * count, load32(room, PATH + 8 * i));
    store32(work, TAKEN_FARS + 4 * count, load32(room, PATH + 8 * i + 4));
  }
  return count;
}

export function settled(room: Uint8Array): u16 {
  check(room.length >= THOROUGH);
  return load16(room, SETTLED);
}

/** It says how many matches there are at `TAKEN_SPANS` and `TAKEN_FARS`, and `settled` how far that goes. Position 0 is at `base`. */
export function cheapestOfAll<W extends Width, B extends Exact<boolean>>(
  d: Cpu<W>,
  isBrotli: B,
  bytes: Uint8Array,
  base: usize,
  room: Uint8Array,
  work: Uint8Array,
  way: Way,
): Int<0, 4095> {
  requires(room.length >= THOROUGH && work.length >= WORK);
  const { from, to, limit } = way;
  const reach = Math.min(way.behind + from + 16, way.window);
  for (const i of [0, 1, 2, 3] as const)
    store32(room, MATCHED + 16 * from + 4 * i, way.repeats[i] <= reach ? Math.max(way.repeats[i], 1) : 1);
  let taken: Int<0, 4095> = 0;
  let run = Math.min(Math.max(way.run, 0), MOST_RUN);
  for (let at = from; at < to; run = 0) {
    const stop = parse(d, isBrotli, bytes, base, room, way, at, run);
    const long = load16(room, LONG);
    taken = retrace(room, work, way, taken, at, stop, long > 0 || way.isFirm ? stop : Math.max(stop - MARGIN, Math.min(at + 1, stop)));
    if (long === 0 || taken === 4095) break;
    at = Math.min(stop + long, limit);
    settle(isBrotli, room, 16 * at, 16 * stop, room[LONG + 4] & 15);
    store32(work, TAKEN_SPANS + 4 * taken, ((stop << 16) | at) >>> 0);
    store32(work, TAKEN_FARS + 4 * taken++, load32(room, MATCHED + 16 * at));
    store32(room, SETTLED, at);
  }
  if (taken === 0 || !way.isFirm || load16(work, TAKEN_SPANS + 4 * taken - 4) !== to) return taken;
  const far = load32(work, TAKEN_FARS + 4 * taken - 4);
  if (far < 1 << WORD_SHIFT)
    store16(work, TAKEN_SPANS + 4 * taken - 4, (endOfMatch(d, bytes, base + to, base + limit, far) - base) & 0xffff);
  return taken;
}
