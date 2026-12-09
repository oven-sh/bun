"use dough";
// From candidates to the matches that save the most
import { add, and, andNot, as16, as32, as8, bitOf, check, either, equalBits, floatBits, gtSigned, int, isZero, load16 } from "dough";
import { load32, loadBlock, max16, min16, or, pack32, requires, shl, shr, shuffle, splat8, store, store16, store32, sub } from "dough";
import { subSaturated16, unzip64, widenHigh16, widenLow16, xor } from "dough";
import { all, all16, halves, iota, lowest, signed32, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { around, differing, equalAhead, iota16, leadingZeros, unlike, unscaled } from "./common.ts";
import { BEFORE_STARTS, CANDIDATES, CURSORS, DISTANCE_COSTS, DISTANCES, ENDS, INDEX_BITS, LOCAL, LONG_COSTS } from "./layout.ts";
import { MAX_DISTANCE, MAX_MATCHES, MAX_STEPS, NEAR, NEXT, NO_CANDIDATE, ORIGIN, SHORT_COSTS, STARTS } from "./layout.ts";
import { STEP_CANDIDATES, STEP_EQUAL, STEP_STARTS, STEP_STRIDE, UNFINISHED, WORK } from "./layout.ts";
import type { Batch, Distance, Match, Step } from "./layout.ts";

type Five<T> = [T, T, T, T, T];
type Cursor = Int<0, 4>;
const MIN_SEGMENT = 64;
/** The steps of each segment */
const FROM = LOCAL;
const TO = FROM + 512;
const LOWEST = TO + 512;
const INDEX = LOWEST + 16;

export class Segments {
  count: u8 = 0;
  left: u16 = 0;
  busy: int = 0;
}

function startOfLongMatch(d: D, b: Batch, bytes: Uint8Array, found: u32): u16 {
  "use noinline";
  requires(bytes.length >= NEAR);
  const position = found >>> 16;
  const distance: Distance = position + MAX_DISTANCE - (found & 0xffff);
  const least = Math.max(b.from, ORIGIN + distance - b.history);
  let start = position - 32;
  for (; start > least; start -= 32) {
    const differs = differing(d, bytes, start - 32, distance);
    if (differs !== 0) return start - leadingZeros(differs);
  }
  return start;
}

/** It goes back from there. */
function take(b: Batch, w: Uint8Array, s: Segments, cursor: Cursor, first: Step, len: u16): u16 {
  requires(w.length >= WORK);
  w[INDEX + cursor] = s.count;
  store16(w, FROM + 2 * s.count++, first);
  const at = b.from + s.left;
  s.left -= Math.min(s.left, len);
  store16(w, LOWEST + 2 * cursor, b.from + s.left);
  return at;
}

/** How far the match goes back, up to 32 */
function note(w: Uint8Array, compared: [u8x32, u8x32], step: Step): Int<0, 63> {
  "use inline";
  requires(w.length >= WORK);
  store16(w, STEP_EQUAL + 2 * step, equalAhead(compared[1]));
  return leadingZeros(unlike(compared[0]));
}

function start(w: Uint8Array, at: int, step: Step): u16 {
  "use inline";
  requires(w.length >= WORK);
  store16(w, STEP_STARTS + 2 * step, at & 0xffff);
  return at & 0xffff;
}

function candidateBefore(w: Uint8Array, at: u16, step: Step): u32 {
  "use inline";
  requires(w.length >= WORK);
  const found = load32(w, CANDIDATES + 4 * at - 4);
  store32(w, STEP_CANDIDATES + 4 * step, found);
  return found;
}

function advance(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, at: u16, step: Step): u16 {
  "use inline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const found = candidateBefore(w, at, step);
  const back = note(w, around(d, bytes, found >>> 16, found & 0xffff), step);
  return start(w, back === 32 ? startOfLongMatch(d, b, bytes, found) : (found >>> 16) - back, step);
}

function followLongMatches(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, first: Int<0, 2087>): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  for (let step = first; step < first + CURSORS * STEP_STRIDE; step += STEP_STRIDE) {
    const found = load32(w, STEP_CANDIDATES + 4 * step);
    if (load16(w, STEP_STARTS + 2 * step) + 32 === found >>> 16) start(w, startOfLongMatch(d, b, bytes, found), step);
  }
}

export function walkShort(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, s: Segments): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const len: u16 = b.hashed - b.from;
  s.count = 0;
  s.left = len;
  let first = take(b, w, s, 0, 0, len < 256 ? len : Math.trunc((len * 2) / 5)),
    second = take(b, w, s, 1, 2 * STEP_STRIDE, len);
  const lowestFirst = load16(w, LOWEST),
    lowestSecond = load16(w, LOWEST + 2);
  const isBusy = (at: u16, least: u16): boolean => at > least && load32(w, CANDIDATES + 4 * at - 4) !== NO_CANDIDATE;
  let step = 0;
  for (; step < 2 * STEP_STRIDE && isBusy(first, lowestFirst) && isBusy(second, lowestSecond); step++) {
    first = advance(d, b, w, bytes, first, step);
    second = advance(d, b, w, bytes, second, 2 * STEP_STRIDE + step);
  }
  let other = step;
  for (; step < 2 * STEP_STRIDE && isBusy(first, lowestFirst); step++) first = advance(d, b, w, bytes, first, step);
  for (; other < 2 * STEP_STRIDE && isBusy(second, lowestSecond); other++) {
    second = advance(d, b, w, bytes, second, 2 * STEP_STRIDE + other);
  }
  store16(w, TO, step);
  store16(w, TO + 2, 2 * STEP_STRIDE + other);
}

/** A cursor has done its part. Where it goes on */
function moveOn(b: Batch, w: Uint8Array, s: Segments, cursor: Cursor, at: u16, step: Step, isFull: boolean): u16 {
  "use noinline";
  requires(w.length >= WORK);
  store16(w, TO + 2 * w[INDEX + cursor], step);
  s.left = Math.min(s.left, Math.max(at, b.from) - b.from);
  if (s.left !== 0 && !isFull) return take(b, w, s, cursor, step, Math.max(MIN_SEGMENT, Math.trunc(s.left / CURSORS)));
  // It goes on with something that is thrown away.
  s.busy -= bitOf(w[INDEX + cursor] !== s.count);
  w[INDEX + cursor] = s.count;
  store16(w, LOWEST + 2 * cursor, b.from + ((b.hashed - b.from) >> 3));
  return b.hashed;
}

/** From the end, in several parts at once: takes the candidate in front of the match that starts first so far. */
export function walk(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, s: Segments): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const len: u16 = b.hashed - b.from;
  s.count = 0;
  s.left = len;
  s.busy = CURSORS;
  const part = Math.trunc((len * 3) / (4 * CURSORS)) + 1;
  let places = ([0, 1, 2, 3, 4] as Five<Cursor>).map(c => take(b, w, s, c, c * STEP_STRIDE, part)) as Five<u16>;
  let step: Int<0, 2087> = 0;
  do {
    for (const stop = step + 4; step < stop; step++) {
      check(step < STEP_STRIDE - 1);
      const found = places.map((at, c) => candidateBefore(w, at, c * STEP_STRIDE + step)) as Five<u32>;
      const compared = found.map(it => around(d, bytes, it >>> 16, it & 0xffff)) as Five<[u8x32, u8x32]>;
      let backs = 0;
      places = found.map((it, c) => {
        const back = note(w, compared[c], c * STEP_STRIDE + step);
        backs |= back;
        return start(w, (it >>> 16) - back, c * STEP_STRIDE + step);
      }) as Five<u16>;
      if (backs < 32) continue;
      followLongMatches(d, b, w, bytes, step);
      places = places.map((_, c) => load16(w, STEP_STARTS + 2 * (c * STEP_STRIDE + step))) as Five<u16>;
    }
    const isFull = step === MAX_STEPS;
    places = places.map((at, c) =>
      at > load16(w, LOWEST + 2 * c) && !isFull ? at : moveOn(b, w, s, c, at, c * STEP_STRIDE + step, isFull),
    ) as Five<u16>;
  } while (s.busy !== 0);
}

export function stepsOf(w: Uint8Array, s: Segments): int {
  requires(w.length >= WORK);
  let steps = 0;
  for (let i = 0; i < s.count; i++) steps += load16(w, TO + 2 * i) - load16(w, FROM + 2 * i);
  return steps;
}

export function scaledHalves(d: D, lessOne: u16x16): u16x16 {
  "use inline";
  const twice = add(lessOne, lessOne);
  return or(twice, subSaturated16(all16(d, 3), or(lessOne, twice)));
}

/** How many matches there are, with the empty one at the end */
export function merge(d: D, b: Batch, w: Uint8Array, bytes: Uint8Array, s: Segments): Match {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  let count: Match = 1,
    unfinished: Int<0, 8255> = 0;
  store(w, BEFORE_STARTS, all16(d, 0x7fff));
  store(w, BEFORE_STARTS + 32, all16(d, 0x7fff));
  store16(w, STARTS, b.end);
  store16(w, ENDS, b.end);
  store32(w, DISTANCES, 0);
  const history = all16(d, Math.min(b.history, MAX_DISTANCE)),
    one = all16(d, 1),
    from = all16(d, b.from),
    end = all16(d, b.end);
  const startOf = (step: u16): int => {
    const found = load32(w, STEP_CANDIDATES + 4 * step);
    const distance = (found >>> 16) + MAX_DISTANCE - (found & 0xffff);
    return Math.max(load16(w, STEP_STARTS + 2 * step), Math.min(ORIGIN + distance - b.history, found >>> 16));
  };
  for (let segment = 0; segment < s.count && load16(w, STARTS + 2 * count - 2) > b.from; segment++) {
    let step: Step = load16(w, FROM + 2 * segment) & 16383,
      stop: Step = load16(w, TO + 2 * segment) & 16383;
    while (step < stop && startOf(step) >= load16(w, STARTS + 2 * count - 2)) step++;
    while (step + 1 < stop && load16(w, STEP_STARTS + 2 * stop - 4) <= b.from) stop--;
    if (step < stop && load32(w, STEP_CANDIDATES + 4 * stop - 4) === NO_CANDIDATE) stop--;
    const last: Match = Math.min(count + (stop - step), MAX_MATCHES);
    for (let i = count; i < last; i += 16, step = (step + 16) & 16383) {
      const low = words(d, w, STEP_CANDIDATES + 4 * step),
        high = words(d, w, STEP_CANDIDATES + 4 * step + 32);
      const earlier = unzip64(pack32(and(low, all(d, 0xffff)), and(high, all(d, 0xffff)))),
        positions = unzip64(pack32(shr(low, 16), shr(high, 16)));
      const distances = xor(sub(positions, earlier), all16(d, MAX_DISTANCE));
      const least = add(subSaturated16(distances, history), all16(d, ORIGIN));
      const equal = andNot(halves(d, w, STEP_EQUAL + 2 * step), gtSigned(least, positions));
      const starts = halves(d, w, STEP_STARTS + 2 * step);
      store(w, STARTS + 2 * i, max16(max16(starts, min16(least, positions)), from));
      store(w, ENDS + 2 * i, min16(add(positions, equal), end));
      const scaled = scaledHalves(d, sub(distances, one));
      store(w, DISTANCES + 4 * i, floatBits(widenLow16(scaled)));
      store(w, DISTANCES + 4 * i + 32, floatBits(widenHigh16(scaled)));
      let bits = int(equalBits(as8(equal), splat8(d, 32)) & 0xffffffffn) & (0xffffffff >>> (32 - 2 * Math.min(last - i, 16)));
      do {
        for (let k = 0; k < 2; k++) {
          store16(w, UNFINISHED + 2 * unfinished, i + (lowest(bits >>> 0) >> 1));
          unfinished = (unfinished + bitOf(bits !== 0)) & 8191;
          bits &= bits - 1;
        }
      } while (bits !== 0);
    }
    count = last;
  }
  for (let round = 0; round < 9 && unfinished !== 0; round++) {
    let kept: Match = 0;
    for (let i = 0; i < unfinished; i++) {
      const match = load16(w, UNFINISHED + 2 * i);
      const at = load16(w, ENDS + 2 * match);
      const equal = lowest(differing(d, bytes, at, unscaled(load32(w, DISTANCES + 4 * match))));
      store16(w, ENDS + 2 * match, Math.min(at + equal, b.end));
      store16(w, UNFINISHED + 2 * kept, match);
      kept = (kept + (equal >> 5)) & 8191;
    }
    unfinished = kept;
  }
  return count;
}

const KEPT = 512;
/** With a match but for its length, then without it */
const SAVED = LOCAL;
/** What is saved is above the index of the match with which it starts. */
const PREPARED = SAVED + 8 * KEPT;
const COST = 64;
const BEHIND_START = 128;
const ENDS_IN = 192;

function prepare(d: D, w: Uint8Array, first: Match, last: u16x16): void {
  "use inline";
  requires(w.length >= WORK);
  const to = PREPARED + 16 * (first & 16);
  const starts = halves(d, w, STARTS + 2 * first),
    ends = halves(d, w, ENDS + 2 * first);
  const behind = add(ends, all16(d, 1));
  let endsIn = add(iota16(d), all16(d, first));
  for (let later = STARTS + 2 * first; ; later -= 16) {
    check(later >= BEFORE_STARTS + 16);
    let isInside = all16(d, 0);
    for (const back of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      isInside = gtSigned(behind, halves(d, w, later - 2 * back));
      endsIn = add(endsIn, isInside);
    }
    if (isZero(isInside)) break;
  }
  store(w, to + ENDS_IN, and(endsIn, all16(d, KEPT - 1)));
  const lens = subSaturated16(ends, starts);
  const short = shuffle(loadBlock(d, w, SHORT_COSTS), as8(min16(lens, all16(d, 15))));
  const lenCosts = add(as16(short), as16(shuffle(loadBlock(d, w, LONG_COSTS), as8(min16(shr(lens, 4), all16(d, 15))))));
  const behindEnd = sub(last, ends),
    behindStart = sub(last, starts);
  const half = (at: Int<0, 8>, ofLen: u32x8, end: u32x8, start: u32x8): void => {
    "use inline";
    const exponents = shr(words(d, w, DISTANCES + 4 * (first + at)), 23);
    const costs = add(ofLen, as32(shuffle(loadBlock(d, w, DISTANCE_COSTS), xor(as8(exponents), splat8(d, 0x80)))));
    const scaled = shl(end, INDEX_BITS + 4);
    store(w, to + 4 * at, scaled);
    store(w, to + COST + 4 * at, sub(add(scaled, shl(costs, INDEX_BITS)), iota(d, first + at)));
    store(w, to + BEHIND_START + 4 * at, shl(start, INDEX_BITS + 4));
    store(w, SAVED + 4 * ((first & (KEPT - 1)) + at), all(d, 0x80000000));
  };
  half(0, widenLow16(lenCosts), widenLow16(behindEnd), widenLow16(behindStart));
  half(8, widenHigh16(lenCosts), widenHigh16(behindEnd), widenHigh16(behindStart));
}

function larger(a: i32, b: i32): i32 {
  "use inline";
  return either(a > b, a >>> 0, b >>> 0) | 0;
}

/** The first of the matches that save the most. A literal costs 16 and a match 33 or more, so 3 bytes are left of it. */
export function choose(d: D, b: Batch, w: Uint8Array, count: Match): Match {
  "use noinline";
  requires(w.length >= WORK);
  // No match spans so many others, but this way nothing depends on that.
  for (let i = KEPT - 32; i < count; i += 16) {
    store(w, ENDS + 2 * i, min16(halves(d, w, ENDS + 2 * i), sub(halves(d, w, STARTS + 2 * (i - (KEPT - 32))), all16(d, 1))));
  }
  store(w, ENDS + 2 * count, all16(d, 0));
  store(w, STARTS + 2 * count, all16(d, 1));
  store(w, DISTANCES + 4 * count, all(d, 0));
  store(w, DISTANCES + 4 * count + 32, all(d, 0));
  const last = all16(d, b.end);
  prepare(d, w, 0, last);
  let best: i32 = 0;
  for (let first = 0; first < count; first += 16) {
    if (first + 16 < count) prepare(d, w, first + 16, last);
    const from = PREPARED + 16 * (first & 16),
      lessLen = SAVED + 4 * (first & (KEPT - 1));
    for (const half of [0, 8] as const) {
      for (const lane of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
        const i = half + lane;
        store32(w, lessLen + 4 * (KEPT + i), best >>> 0);
        const other = SAVED + 4 * load16(w, from + ENDS_IN + 2 * i);
        const behind = larger((load32(w, other) + load32(w, from + 4 * i)) | 0, signed32(w, other + 4 * KEPT));
        store16(w, NEXT + 2 * (first + i), behind & 0xffff);
        const less = ((behind & ~MAX_MATCHES) - load32(w, from + COST + 4 * i)) | 0;
        store32(w, lessLen + 4 * i, less >>> 0);
        best = larger(best, (less + load32(w, from + BEHIND_START + 4 * i)) | 0);
      }
    }
  }
  return best & MAX_MATCHES;
}
