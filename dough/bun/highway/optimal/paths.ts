"use dough";
// Finds a cheap sequence of commands in one pass, at the prices that the commands so far suggest
import { add, and, as16, as32, as64, as8, at128, bitOf, check, choose, either, either64, eq, evenBlocks, evens32, gtSigned } from "dough";
import { i64, int, isInside, lane, load, load16, load32, load64, loadI64s, maxSigned32, oddBlocks, odds32, or, packSigned16 } from "dough";
import { requires, shl, shrSigned, shuffle, splat16, splat32, splat64, store, store16, store32, store64, storeI64s, sub } from "dough";
import { topBits, u32x4, u64, u64x2, u8x16, withLane, wrapI64, wrapU64 } from "dough";
import { all, bitsOfMask, iota, lowest, signed32, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { BASES, BATCH, BEST, BIT, CODES, COSTS, DELTAS, LAST, LITERAL_COSTS, LITERALS, LONG, LONGER_RUNS, MATCH_RING } from "./layout.ts";
import { MATCHES, MAX_STEPS, PARTS, PREFIXES, ROWS, RUN_COUNT, RUNS, SPAN, SPOTS, STEP, STEPS, SUMMARIES, TRIED, WORDS } from "./layout.ts";
import { WORK } from "./layout.ts";
import type { Paths, Position } from "./layout.ts";
import { bitsFor, byCode, countOf, priceBatch, symbolFor } from "./model.ts";
import { addStep, byContext, byLength, copyCode, costAt, insertCode, lastDistances, lengthAt, lower, matchLength } from "./steps.ts";
import { noteLong, pushedIf, reach, tryCopy, tryMatch } from "./steps.ts";
import { findPrefixes, findWords, FOUND } from "./words.ts";

/** Not done here: to search from `a` on for what starts at `b` or later, to catch up to `a` after a copy from `b`, to try the dictionary */
export type Help = (what: u32, a: usize, b: usize) => usize;
type Spot = Int<0, 4095>;

const UNREACHED = 1 << 30;
const STRETCH = 704;
const REACH = 2 * LONG + 2 * SPAN + BATCH;
const MAX_STEPS_FROM_ONE = 256;
const NO_SYMBOL = 127;

function larger(a: u64x4, b: u64x4): u64x4 {
  "use inline";
  return choose(gtSigned(a, b), a, b);
}

/**
 * Clears `starts`. The matches become the largest so far, going on from their last, and the summaries the longest length, above every other
 * of 8 bits for a match that is longer than those before. A bit for each position from `first` on where no match is long `enough`
 */
function spreadMatches(d: D, w: Uint8Array, starts: Lasting<i64[]>, from: Int<0, 960>, first: i32, enough: i32): u64 {
  "use inline";
  requires(w.length >= WORK && starts.length >= 4 * MATCH_RING);
  let latest = as64(load(d, w, MATCHES + 32 * 63));
  let areShort = 0n;
  for (let i = 0; i < 64; i += 8) {
    const two = (k: Int<0, 6>): u32x8 => {
      "use inline";
      const at = 4 * (from + i + k);
      const a = loadI64s(d, starts, at),
        b = loadI64s(d, starts, at + 4);
      const sooner = larger(latest, a);
      latest = larger(latest, larger(a, b));
      storeI64s(d, starts, at, splat64(d, 0n));
      storeI64s(d, starts, at + 4, splat64(d, 0n));
      store(w, MATCHES + 32 * (i + k), sooner);
      store(w, MATCHES + 32 * (i + k + 1), latest);
      return odds32(as32(sooner), as32(latest));
    };
    const a = two(0);
    const b = two(2);
    const c = two(4);
    const e = two(6);
    const place = iota(d, first + i);
    let record = place,
      bits = all(d, 0);
    const note = (ends: u32x8, bit: u8): void => {
      const last = shrSigned(ends, 7);
      bits = or(bits, and(gtSigned(last, record), all(d, bit)));
      record = maxSigned32(record, last);
    };
    note(evenBlocks(evens32(a, b), evens32(c, e)), 1);
    note(evenBlocks(odds32(a, b), odds32(c, e)), 4);
    note(oddBlocks(evens32(a, b), evens32(c, e)), 16);
    note(oddBlocks(odds32(a, b), odds32(c, e)), 64);
    const longest = add(sub(record, place), all(d, 1));
    store(w, SUMMARIES + 4 * i, or(shl(longest, 8), bits));
    areShort |= wrapU64(u64(bitsOfMask(gtSigned(all(d, enough), longest))) << u64(i));
  }
  return areShort;
}

/** For the batch that has `position` */
function prepare(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, position: Position, help: Help): void {
  "use noinline";
  requires(w.length >= WORK);
  const first = position - (position & (BATCH - 1));
  if (first + BATCH + SPAN > p.searched && p.searched < p.end) p.searched = help(0, p.searched, position);
  const { starts, words: c } = p;
  const bytes = ring.subarray((first & p.mask) >>> 0);
  check(starts.length >= 4 * MATCH_RING && c.length >= WORDS && bytes.length >= 136);
  findPrefixes(d, w, c, bytes, spreadMatches(d, w, starts, first & 960, (first - p.blockStart) | 0, p.enough));
  const before = ((first - 2) & p.mask) >>> 0,
    literals = LITERALS + 2 * (first & (SPOTS - BATCH));
  let secondLast = load32(w, PARTS + 4 * (first === 0 ? 0 : ring[before])),
    last = load32(w, PARTS + 4 * (first === 0 ? 0 : ring[before + 1]));
  for (let four = 0; four < BATCH; four += 4) {
    for (const i of [four, four + 1, four + 2, four + 3] as const) {
      const byte = bytes[i];
      const tagged = (((secondLast >>> 16) | last) & 0x3f00) | byte;
      secondLast = last;
      last = load32(w, PARTS + 4 * byte);
      store16(w, literals + 2 * i, tagged);
      store32(w, LITERAL_COSTS + 4 * i, countOf(w, tagged));
    }
  }
  p.batchCost = priceBatch(d, w) >>> 15;
}

function priceAgain(d: D, w: Uint8Array, position: Position): void {
  "use noinline";
  requires(w.length >= WORK);
  const literals = LITERALS + 2 * (position & (SPOTS - BATCH));
  for (let i = 0; i < BATCH; i++) store32(w, LITERAL_COSTS + 4 * i, countOf(w, load16(w, literals + 2 * i) & 16383));
  priceBatch(d, w);
}

function codesAt(d: D, ring: Uint8Array, a: u32, b: u32, c: u32, e: u32, pair: u16): u32 {
  "use inline";
  requires(a + 8 <= ring.length && b + 8 <= ring.length && c + 8 <= ring.length && e + 8 <= ring.length);
  const nearby = as8(u64x2(load64(ring, a), load64(ring, b))),
    wanted = splat16(at128(d), pair);
  const some = as16(shuffle(nearby, u8x16(3, 4, 11, 12, 128, 128, 128, 128, 4, 5, 2, 3, 5, 6, 1, 2))),
    more = as16(shuffle(nearby, u8x16(6, 7, 0, 1, 12, 13, 10, 11, 13, 14, 9, 10, 14, 15, 8, 9)));
  const first = withLane(withLane(some, 2, load16(ring, c)), 3, load16(ring, e));
  return int(topBits(packSigned16(eq(first, wanted), eq(more, wanted))) & 0xffffn);
}

function codesAtTheEdge(d: D, ring: Uint8Array, a: u32, b: u32, c: u32, e: u32, pair: u16): u32 {
  "use cold";
  const last = Math.min(ring.length - 8, 0xffffffff);
  if (last < 0 || (a | b | c | e) < 0) return 0xffff;
  return codesAt(d, ring, Math.min(a, last), Math.min(b, last), Math.min(c, last), Math.min(e, last), pair);
}

/** A bit for each of the 16 short distance codes that may lead to a match */
function shortCodes(d: D, ring: Uint8Array, mask: u32, position: int, distances: u32x4): u32 {
  "use inline";
  const e = at128(d);
  // The farthest of the positions that each of the last distances stands for
  const ahead = sub(add(splat32(e, position >>> 0), u32x4(3, 3, 0, 0)), distances);
  const starts = as64(sub(and(ahead, splat32(e, mask)), u32x4(6, 6, 0, 0)));
  const some = lane(starts, 0),
    more = lane(starts, 1),
    here = (position & mask) >>> 0,
    room = ring.length - 7;
  const a = int(some & 0xffffffffn),
    b = int(some >> 32n),
    c = int(more & 0xffffffffn),
    f = int(more >> 32n);
  check(here + 2 <= ring.length);
  if (a < room && b < room && c < room && f < room) return codesAt(d, ring, a, b, c, f, load16(ring, here));
  return codesAtTheEdge(d, ring, a, b, c, f, load16(ring, here));
}

function tryShortCodes(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, offset: Spot, all: u32): void {
  "use inline";
  requires(w.length >= WORK);
  const position = p.base + offset,
    cost = costAt(w, offset),
    run = lengthAt(w, offset);
  const last = lastDistances(d, w, cost),
    insert = insertCode(w, run),
    farthest = Math.min(position, p.maxBackward),
    most = Math.min(p.end - position, LONG + 1) >>> 0;
  let tried: u32 = 1;
  store(w, LAST, last);
  for (let codes = all; codes !== 0; codes = (codes & (codes - 1)) >>> 0) {
    const code = lowest(codes) & 15;
    const distance = (load32(w, LAST + 4 * (w[BASES + code] & 3)) + w[DELTAS + code] - 3) >>> 0;
    if ((distance - 1) >>> 0 >= farthest) continue;
    const length = matchLength(d, ring, p.mask, position, distance, 0, most);
    if (length <= tried) continue;
    const base = addStep(p, w, pushedIf(d, code !== 0, last, distance), cost, run, offset, 0);
    const isImplied = (code | (insert >> 3)) === 0;
    const row = either(isImplied, CODES + insert, insert) & (ROWS - 1);
    tryCopy(d, p, w, ring, base, row, either(isImplied, NO_SYMBOL, code) & 127, offset, (offset + length) & 0xffff, distance);
    tried = length;
  }
}

function tryWords(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, offset: Spot, longest: u32): void {
  "use noinline";
  requires(w.length >= WORK);
  const position: Position = p.base + offset,
    c = p.words;
  const near = ring.subarray((position & p.mask) >>> 0);
  check(c.length >= WORDS && near.length >= 48);
  const count = findWords(d, w, c, near, offset & 63, longest);
  if (count === 0) return;
  const first = p.maxCopyDistance(position) + 1,
    cost = costAt(w, offset),
    run = lengthAt(w, offset);
  const last = lastDistances(d, w, cost),
    row = insertCode(w, run);
  for (let i = 0; i < count; i++) {
    const word = load32(w, FOUND + 8 * i),
      length = w[FOUND + 8 * i + 4];
    const distance = first + (word >>> 5);
    if (distance > p.maxDistance || length > p.end - position) continue;
    const bits = bitsFor(distance >>> 0);
    const symbols = byLength(w, row, word & 31) + byContext(w, symbolFor(distance >>> 0, bits), 2 + bitOf((word & 31) > 4));
    lower(w, offset + length, (addStep(p, w, last, cost, run, offset, word) + bits * BIT + symbols) | 0);
    reach(p, offset + length);
  }
}

/** What a short code stands for where the dictionary is tried */
export function shortDistance(p: Paths, code: usize): i32 {
  return (load32(p.w, LAST + 4 * p.w[BASES + code]) + p.w[DELTAS + code] - 3) | 0;
}

/** From the dictionary, with a short code or else 16 */
export function tryFarCopy(d: D, p: Paths, distance: usize, code: Int<0, 16>, length: u32): void {
  const w = p.w,
    offset: Spot = p.offset;
  check(w.length >= WORK);
  const bits = code < 16 ? 0 : bitsFor(distance >>> 0),
    insert = insertCode(w, p.length);
  const last = pushedIf(d, code !== 0, lastDistances(d, w, p.cost), distance >>> 0);
  const base = addStep(p, w, last, p.cost, p.length, offset, 0) + bits * BIT,
    isImplied = code === 0 && insert < ROWS - CODES;
  const row = isImplied ? CODES + insert : insert,
    symbol = isImplied ? NO_SYMBOL : code < 16 ? code : symbolFor(distance >>> 0, bits);
  const cost = (of: u32): i32 => (base + byCode(w, row, copyCode(w, of)) + byContext(w, symbol, Math.min((of - 2) >>> 0, 3))) | 0;
  if (length > LONG) return noteLong(p, offset + length, cost(length));
  for (let some = 2; some <= length; some++) lower(w, offset + some, cost(some));
  reach(p, offset + length);
}

function tryDictionary(d: D, p: Paths, w: Uint8Array, offset: Spot, longest: u32, help: Help): u32 {
  "use cold";
  requires(w.length >= WORK);
  p.offset = offset;
  p.cost = costAt(w, offset);
  p.length = lengthAt(w, offset);
  store(w, LAST, lastDistances(d, w, p.cost));
  return help(2, p.base + offset, longest);
}

function visit(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, offset: Spot, help: Help): void {
  "use inline";
  requires(w.length >= WORK);
  const at = offset & 63;
  const codes = shortCodes(d, ring, p.mask, p.base + offset, lastDistances(d, w, signed32(w, BEST + 8 * at + 4)));
  const summary = load32(w, SUMMARIES + 4 * at),
    now = as64(load(d, w, MATCHES + 32 * at));
  let news = summary & 255 & ~bitsOfMask(as32(eq(now, as64(load(d, w, TRIED)))));
  store(w, TRIED, now);
  for (; news !== 0; news &= news - 1) tryMatch(d, p, w, ring, offset, (lowest(news) >> 1) & 3);
  if (codes !== 0) tryShortCodes(d, p, w, ring, offset, codes);
  let longest = summary >>> 8;
  if (p.hasDictionary) longest = tryDictionary(d, p, w, offset, longest, help);
  if (w[PREFIXES + at] !== 0) tryWords(d, p, w, ring, offset, Math.max(longest, 3));
}

function skip(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, offset: Spot, help: Help): void {
  "use cold";
  requires(w.length >= WORK);
  const next: Position = p.base + p.longEnd,
    here: Position = p.base + offset,
    starts = p.starts;
  check(starts.length >= 4 * MATCH_RING);
  let latest = as64(load(d, w, MATCHES + 32 * 63));
  for (let passed = here - (here & 63) + BATCH; passed < Math.min(p.searched, next - (next & 63)); passed++) {
    const at = 4 * (passed & (MATCH_RING - 1));
    latest = larger(latest, loadI64s(d, starts, at));
    storeI64s(d, starts, at, splat64(d, 0n));
  }
  store(w, MATCHES + 32 * 63, latest);
  if (next > p.searched) {
    help(1, next, load32(w, STEPS + 32 * (p.longCost & STEP)));
    p.searched = next;
  }
  // What repeats within a repetition takes up the tables.
  for (let i = 0; i < 4; i++) {
    const distance = next - p.longEnds[i];
    if (!isInside(distance - 1, Math.min(next, p.maxBackward))) continue;
    const length = matchLength(d, ring, p.mask, next, distance >>> 0, 0, Math.min(p.end - next, LONG + SPAN) >>> 0);
    const found = wrapI64(wrapI64(i64(next + length - p.blockStart) << 39n) - i64(distance * 512 - length)),
      at = 4 * (next & (MATCH_RING - 1)) + 3;
    if (found > starts[at]) starts[at] = found;
  }
  for (let i = 3; i > 0; i--) p.longEnds[i] = p.longEnds[i - 1];
  p.longEnds[0] = next;
  prepare(d, p, w, ring, next, help);
}

function unreached(d: D, w: Uint8Array, offset: Int<0, 4048>): void {
  "use inline";
  requires(w.length >= WORK);
  for (const i of [0, 32, 64, 96, 128, 160, 192, 224] as const) store(w, COSTS + 4 * offset + i, all(d, UNREACHED));
}

function high(cost: u32): u64 {
  "use inline";
  return wrapU64(u64(cost) << 32n);
}

function endsAt(p: Paths, offset: u32, cost: i32, length: u32): void {
  p.offset = offset;
  p.cost = cost;
  p.length = length;
}

/** Notes where it ends, and how. `pending` literals come before `start`. */
export function find(d: D, p: Paths, w: Uint8Array, ring: Uint8Array, start: Position, isFirst: boolean, pending: u32, help: Help): void {
  "use noinline";
  requires(w.length >= WORK);
  if (isFirst) prepare(d, p, w, ring, start, help);
  else priceAgain(d, w, start);
  let offset: Spot = BATCH + (start & 63);
  p.base = start - offset;
  p.origin = p.far = p.furthest = BATCH + (start & 63);
  for (let i = 0; i < 2 * BATCH + REACH; i += BATCH) unreached(d, w, i);
  store(w, TRIED, all(d, 0));
  p.stepCount = 1;
  p.longEnd = p.longCost = 0;
  // The cost is above the length, so that the lesser number is the better run.
  let run = high(load32(w, RUNS + 4 * Math.min(pending, RUN_COUNT - 1))) | u64(pending);
  const stretch = Math.min(8 * p.commandsDue, STRETCH);
  let stop: u16 = offset + Math.min(stretch, p.end - start);
  let deadline: u16 = (stop + stretch) & 0xffff,
    pause: u16 = Math.min(stop, 2 * BATCH);
  const one = high(load32(w, RUNS + 4)),
    margin = (p.margin + p.extraMargin) | 0,
    second = load32(w, LONGER_RUNS + 4);
  let more = load32(w, LONGER_RUNS + 4 * Math.min(pending, RUN_COUNT - 1));
  for (;;) {
    const far = p.far,
      farCost = signed32(w, COSTS + 4 * (far & (SPOTS - 1)));
    let isPassedBy: Int<0, 1>;
    for (;;) {
      const cost = high(load32(w, COSTS + 4 * offset));
      const best = either64(wrapI64(cost) < wrapI64(run), cost, run),
        goingOn = wrapU64(run + high(more)),
        anew = wrapU64(cost + one);
      const isAnew = wrapI64(anew) <= wrapI64(goingOn);
      more = either(isAnew, second, load32(w, LONGER_RUNS + 4 * Math.min(int(run & 0xffffffffn) + 1, RUN_COUNT - 1)));
      run = either64(isAnew, anew, goingOn);
      store64(w, BEST + 8 * (offset & 63), best);
      const limit = (int(best >> 32n) + margin) | 0;
      const areAbove = bitsOfMask(gtSigned(words(d, w, COSTS + 4 * offset + 4), all(d, limit)));
      isPassedBy = bitOf(areAbove !== 255) | (bitOf(farCost <= limit) & bitOf(offset < far));
      if (isPassedBy === 0 || offset >= pause) break;
      run = wrapU64(run + high(load32(w, LITERAL_COSTS + 4 * (offset & 63))) + 1n);
      offset = (offset + 1) & (SPOTS - 1);
    }
    if (offset >= pause) {
      if ((offset & 63) === 0 && p.base + offset < p.end) {
        unreached(d, w, offset + REACH);
        prepare(d, p, w, ring, p.base + offset, help);
      }
      if (offset >= stop && (offset >= p.furthest || (offset >= deadline && isPassedBy === 0))) {
        return endsAt(p, offset, costAt(w, offset), lengthAt(w, offset));
      }
      pause = Math.min(offset < stop ? stop : Math.min(p.furthest, deadline), (offset | 63) + 1);
    }
    if (isPassedBy === 0) {
      const isWorthIt = Math.imul(load32(w, SUMMARIES + 4 * (offset & 63)) >>> 8, p.batchCost) >>> 0 > 16 * BATCH;
      if (lengthAt(w, offset) <= p.patience || isWorthIt || w[PREFIXES + (offset & 63)] !== 0) {
        visit(d, p, w, ring, offset, help);
        if (p.longEnd !== 0) {
          skip(d, p, w, ring, offset, help);
          return endsAt(p, p.longEnd, p.longCost, 0);
        }
        if (p.stepCount > MAX_STEPS - MAX_STEPS_FROM_ONE) stop = deadline = pause = 0;
      }
    }
    run = wrapU64(run + high(load32(w, LITERAL_COSTS + 4 * (offset & 63))) + 1n);
    offset = (offset + 1) & (SPOTS - 1);
  }
}
