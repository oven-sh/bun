"use dough";
"use on demand";
// Stages go through lists for a chunk of the input without branching on it. What goes on in which order is decided here.
import { and, andNot, bitOf, check, eq, gtSigned, load, load16, load32, splat8, store32, soft } from "dough";
import type { Buf } from "../../rust/buf.ts";
import type { Vec } from "../../rust/vec.ts";
import { lowest, ones } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { extend, less, same, signs } from "./common.ts";
import { bitsPerLiteral, countSymbols, emit, number, SAMPLE_LEN, settle } from "./emit.ts";
import {
  BACK_LONG,
  BACK_SHORT,
  CHOSEN_OFFSETS,
  CHOSEN_SPANS,
  CHUNK,
  COUNTS,
  Effort,
  LOCAL,
  MARGIN,
  MORE,
  NOTHING,
  SPANS,
} from "./layout.ts";
import { Stages, UNKNOWN, WORK } from "./layout.ts";
import type { Count, Position } from "./layout.ts";
import { cover, measure, openLen, startSooner } from "./measure.ts";
import { findPeriod, listOpen, preferRepeats, rejoin, Share } from "./open.ts";
import { exchangeLong, exchangeShort, pick, pickAny, rank } from "./pick.ts";
import { hurry, walk } from "./walk.ts";

type Bytes = Lasting<Uint8Array>;
type Len = Int<4, 8>;
/** Nothing is found in less. */
const LEN_MIN = 64;
const LONG_LEN = 256;
const SOME = 4000;
const MANY = 1 << 16;

class Trend {
  repeating: u32 = 0;
  idle: u32 = 0;
  hashed: u32 = 0;
  perBit: u16 = 0;
  shortLen: u8 = 0;
  isCovered = false;
  isPoor = false;
  isDense = false;
  isText = false;
  isRich = false;
  walks = false;
  doubt: u8 = 0;

  read(from: Lasting<u32[]>): void {
    check(from.length >= 12);
    this.repeating = from[0];
    this.idle = from[1];
    this.hashed = from[2];
    this.perBit = from[3] & 0xffff;
    this.shortLen = from[4] & 255;
    this.isCovered = from[5] !== 0;
    this.isPoor = from[6] !== 0;
    this.isDense = from[7] !== 0;
    this.isText = from[8] !== 0;
    this.isRich = from[9] !== 0;
    this.walks = from[10] !== 0;
    this.doubt = from[11] & 255;
  }

  write(to: Lasting<u32[]>): void {
    check(to.length >= 12);
    to[0] = this.repeating;
    to[1] = this.idle;
    to[2] = this.hashed;
    to[3] = this.perBit;
    to[4] = this.shortLen;
    to[5] = bitOf(this.isCovered);
    to[6] = bitOf(this.isPoor);
    to[7] = bitOf(this.isDense);
    to[8] = bitOf(this.isText);
    to[9] = bitOf(this.isRich);
    to[10] = bitOf(this.walks);
    to[11] = this.doubt;
  }
}

const plain = new Effort();
const forText = new Effort();
const trend = new Trend();
const kept = soft<Stages>(1);
const repeats: Inline<Uint32Array, 3> = new Uint32Array(3);

export function setEffort(
  i: usize,
  isSingle: boolean,
  isHasty: boolean,
  isNarrow: boolean,
  shortLen: u8,
  cut: u8,
  wideBelow: u8,
  shares: [u16, u16, u16, u16, u16],
): void {
  const it = i === 0 ? plain : forText;
  it.isSingle = isSingle;
  it.isHasty = isHasty;
  it.isNarrow = isNarrow;
  it.shortLen = shortLen;
  it.cut = cut;
  it.wideBelow = wideBelow;
  [it.narrowFrom, it.allFrom, it.secondFrom, it.repeatsFrom, it.recordsFrom] = shares;
}

export function repeatAfterStages(i: usize): u32 {
  return repeats[i];
}

function stagesFor(bytes: Bytes, long: Lasting<u32[]>, short: Lasting<u32[]>, index: u32): Stages {
  const c = kept[0] ?? new Stages();
  kept[0] = c;
  c.lookAt(bytes);
  c.long = long;
  c.short = short;
  c.firstIndex = index;
  return c;
}

function letGo(c: Stages): void {
  c.lookAt(NOTHING);
  c.long = c.short = c.sequences = [];
  c.literals = NOTHING;
}

/** A hasty search does it by itself. */
export function indexInStages(d: D, bytes: Bytes, long: Lasting<u32[]>, short: Lasting<u32[]>, index: u32, start: usize): void {
  if (bytes.length < LEN_MIN || plain.isHasty) return;
  const c = stagesFor(bytes, long, short, index);
  for (let from = start; from + 8 < bytes.length; from += CHUNK) {
    c.aim(from, CHUNK);
    rank(d, c);
    exchangeLong(d, c, pick(d, c, plain.isNarrow ? 1 : 3, -1));
  }
  letGo(c);
}

/** How many bytes to hash from `at` on. What is in the table is lost with a change, or has yet to get there. */
function chooseLen(d: D, c: Stages, usual: Len, at: Position, done: u32, isCrowded: boolean): Len {
  // Where literals take few bits, short matches save nothing.
  const len = (trend.shortLen === 8 ? trend.perBit >= 72 : isCrowded && trend.perBit >= 84) ? 8 : usual;
  trend.hashed = Math.min(trend.hashed + done, UNKNOWN);
  const patience = len === 8 ? SOME : len === 7 ? 3 * MANY : MANY;
  if (len === trend.shortLen || (trend.shortLen !== 8 && trend.hashed < patience)) return Math.min(Math.max(trend.shortLen, 4), 8);
  for (let from = less(at, (trend.shortLen !== 0 ? 12 : 64) * CHUNK); trend.hashed >= MANY && at > MARGIN && from + 8 < at; from += CHUNK) {
    c.aim(from, Math.min(CHUNK, at - 8 - from));
    rank(d, c);
    exchangeShort(d, c, len, pick(d, c, 3, len > 4 ? 2 : 1));
  }
  trend.hashed = trend.shortLen !== 0 ? 0 : SOME;
  trend.shortLen = len;
  return len;
}

function takeIfLong(d: D, c: Stages, start: u16, offset: u32): boolean {
  const end = extend(d, c, start, offset, c.longest);
  if (end < LONG_LEN) return false;
  store32(c.w, CHOSEN_SPANS, (start | (end << 16)) >>> 0);
  store32(c.w, CHOSEN_OFFSETS, offset);
  startSooner(d, c, c.anchor);
  number(d, c, 1, true);
  emit(d, c, CHOSEN_SPANS, 0, 1);
  countSymbols(d, c, 1);
  return true;
}

/** One that the end of the last block has cut off, or a pattern at the very start */
function takeLongMatch(d: D, c: Stages): void {
  const HEADER = 16,
    bytes = c.bytes;
  c.aim(c.anchor, 0);
  if ((c.recent - 1) >>> 0 < c.anchor) takeIfLong(d, c, c.start, c.recent);
  for (let first = 1; first < 128 && c.anchor === 0; first += 32) {
    const alike = (at: u8): u8x32 => eq(load(d, bytes, at + first), splat8(d, bytes[at]));
    let periods = signs(and(and(alike(HEADER), alike(HEADER + 1)), alike(HEADER + 40)));
    while (periods !== 0 && !takeIfLong(d, c, HEADER + first + lowest(periods), first + lowest(periods)))
      periods = (periods & (periods - 1)) >>> 0;
  }
}

/** For hasty searches, UTF-8 is text. */
function lookForText(d: D, bytes: Uint8Array, from: Position): void {
  const step = (bytes.length - from) >> 3,
    least = splat8(d, plain.isHasty ? 248 : 128);
  let others = 0;
  for (let at = from; at + step <= bytes.length; at += step) {
    const some = load(d, bytes, at);
    others += bitOf(signs(andNot(gtSigned(splat8(d, 9), some), gtSigned(least, some))) !== 0);
  }
  trend.isText = others <= (trend.isText ? 4 : 1);
}

/** Whether to try with a little first */
function lookAtSamples(d: D, c: Stages, effort: Effort): boolean {
  const bytes = c.bytes,
    first = c.anchor,
    last = bytes.length - 64;
  const highIn = (at: int): int => ones(signs(load(d, bytes, at))) + ones(signs(load(d, bytes, at + 32)));
  // What is not text has its matches further apart.
  trend.isDense = effort.isSingle && 4 * (highIn(first + ((last - first) >> 1)) + highIn(last)) >= effort.allFrom;
  const bits = last - first > 512 ? bitsPerLiteral(d, c.w, bytes.subarray(first + Math.min((last - first) >> 2, CHUNK >> 2))) : 80;
  const looksRandom = last - first > 2048 && bits >= 100;
  trend.idle = bitOf(looksRandom);
  // Runs do not end up as literals.
  if (bits >= 14) trend.perBit = Math.max(Math.trunc(4096 / (bits + 10)), 48);
  // So that it shows soon if hashes are too short.
  return looksRandom || (effort.isHasty && trend.perBit >= 84 && last - first > 8192);
}

function byRepeats(isOften: boolean, seldom: u8, often: u8): u8 {
  return isOften ? often - (trend.repeating >= 128 ? often >> 2 : 0) : seldom;
}

function numberAndEmit(d: D, c: Stages, areChosen: boolean, sooner: Position, count: Count): void {
  trend.repeating = Math.trunc(((areChosen ? number(d, c, count, true) : number(d, c, count, false)) * 256) / count);
  emit(d, c, areChosen ? CHOSEN_SPANS : SPANS, sooner, count);
  countSymbols(d, c, count);
}

function countRepeats(d: D, c: Stages, chosen: Count): u32 {
  const { recent, second, third } = c;
  const count = number(d, c, chosen, true);
  c.recent = recent;
  c.second = second;
  c.third = third;
  return count;
}

class Search {
  private shortLen: Len = 4;
  private repeatsFrom: u16 = 0;
  private later: Int<-1, 2> = -1;
  private openFrom: Position = 0;
  private sampledAt: int = SAMPLE_LEN;
  private literalsBefore: u32 = 0;
  private anchorBefore: Position = 0;

  constructor(
    private readonly c: Stages,
    private readonly effort: Effort,
    private readonly firstLiteral: u32,
    private looksRandom: boolean,
  ) {}

  private chooseLen(d: D, at: Position, done: u32, isCrowded: boolean): void {
    const effort = this.effort;
    this.shortLen = effort.isHasty ? chooseLen(d, this.c, effort.shortLen, at, done, isCrowded) : effort.shortLen;
    this.repeatsFrom = this.shortLen === 8 ? Math.max(80, trend.perBit) : effort.repeatsFrom;
    this.later = !effort.isSingle ? -1 : this.shortLen > 4 ? 2 : 1;
  }

  private exchange(d: D, count: Count): void {
    if (this.effort.isSingle) exchangeShort(d, this.c, this.shortLen, count);
    else exchangeLong(d, this.c, count);
  }

  /** Indexes a little of what the last match covers, for when what it copies is out of reach. */
  private indexCovered(d: D, first: Position): void {
    const { c, effort } = this;
    for (let from = Math.max(first, less(c.anchor, c.recent)); from + LONG_LEN <= c.anchor; from += 1536) {
      if (effort.isHasty && same(load(d, c.bytes, from), load(d, c.bytes, from + 12)) === 0xffffffff) continue;
      c.aim(from, 96);
      rank(d, c);
      this.exchange(d, pick(d, c, effort.isSingle && !effort.isHasty ? 1 : 3, this.later));
    }
  }

  /** Whether there are that many bytes per match, as which 8 literals count, or fewer in a walk of short steps */
  private isSparse(count: Count, bytes: u8): boolean {
    const c = this.c;
    const end = Math.max(c.anchor, c.base + c.end);
    const literals = (c.literalsEnd - this.literalsBefore + end - c.anchor) * (trend.walks && trend.isText && bytes <= 12 ? 3 : 1);
    return (8 * count + literals) * bytes <= 8 * (end - this.anchorBefore);
  }

  /** Where the next chunk starts */
  private goOn(d: D, len: u32, isCrowded: boolean): Position {
    const c = this.c;
    const from = c.base + c.end;
    this.chooseLen(d, from, len, isCrowded);
    if (c.anchor <= from + 64) return from;
    this.indexCovered(d, from);
    return c.anchor - 32;
  }

  private walk(d: D, len: u32): Position {
    const { c, effort, shortLen } = this;
    const found = effort.isNarrow
      ? walk(d, c, shortLen, 4)
      : effort.isHasty && trend.isRich
        ? hurry(d, c, shortLen)
        : walk(d, c, shortLen, 1);
    if (found !== 0) numberAndEmit(d, c, false, 0, found);
    const isOften = trend.repeating >= Math.min(Math.max(this.repeatsFrom, 48), 128);
    trend.walks = c.end - c.start === len && this.isSparse(found, effort.isHasty ? byRepeats(isOften, 28, 12) : 32);
    if (effort.isHasty) trend.isRich = !this.isSparse(found, trend.isRich ? 72 : 36);
    this.openFrom = c.base + c.end;
    return this.goOn(d, len, false);
  }

  private pick(d: D, isProbe: boolean): Count {
    const { c, effort, later } = this;
    if (effort.isSingle && trend.isDense) return pickAny(d, c, 1);
    if (effort.isHasty) return pick(d, c, isProbe || !(trend.isPoor || trend.isCovered) ? 1 : trend.isPoor ? 3 : 2, later);
    return pick(d, c, effort.isSingle || trend.isDense || effort.isNarrow ? 1 : 3, later);
  }

  private step(d: D, from: Position): Position {
    const { c, effort } = this,
      w = c.w;
    const isProbe = this.looksRandom || (trend.idle > 2 && trend.idle % 4 === 0);
    const isThin = trend.idle >= 2 && !isProbe && c.bytes.length - from >= CHUNK >> 1;
    const step = 2 << Math.min(trend.idle, trend.idle > 12 ? 6 : 5);
    this.looksRandom = false;
    c.aim(from, isThin ? 256 * step : isProbe ? CHUNK >> 2 : CHUNK);
    const len = c.end - c.start,
      covered = less(c.anchor, c.base) >>> 0;
    const hasSecond = !isThin && !effort.isSingle && covered < c.end && (!trend.isCovered || trend.repeating >= effort.recordsFrom);
    this.literalsBefore = c.literalsEnd;
    this.anchorBefore = c.anchor;
    if (trend.walks) return this.walk(d, len);

    if (!isThin) rank(d, c);
    const tried = isThin ? pickAny(d, c, step) : this.pick(d, isProbe);
    if (isThin) exchangeShort(d, c, this.shortLen, tried);
    else this.exchange(d, tried);
    let count = measure(d, c, tried, BACK_LONG);
    let chosen = hasSecond ? cover(d, c, trend.perBit, covered, count, false) : cover(d, c, trend.perBit, covered, count, true);
    if (isThin && chosen !== 0) {
      // Where there are some, there are more. A long one may only be found like this.
      const start = load16(w, CHOSEN_SPANS),
        end = load16(w, CHOSEN_SPANS + 2),
        had = chosen;
      chosen = bitOf(end - start >= 64);
      if (had >= 3 || end - start >= (effort.allFrom > 256 ? 8 : 6))
        c.end = Math.max(c.start + 1, chosen !== 0 ? Math.min(end, c.end) : less(start, 64 * step));
    }
    const left = openLen(d, c, Math.max(covered, c.start), chosen);
    const open = Math.trunc((left * 256) / len);
    // The demands of a first round leave more.
    if (!effort.isHasty) trend.isCovered = left * 64 < effort.secondFrom * (hasSecond ? 4 : 3) * chosen;

    if (hasSecond) {
      while (chosen > 1 && load16(w, CHOSEN_SPANS + 4 * chosen - 6) >= c.end) chosen--;
      // The next chunk may have long matches that start here.
      const to = c.end - (c.end + 8 === c.limit ? 0 : BACK_LONG),
        first = Math.max(less(this.openFrom, c.base) >>> 0, covered, c.start >> 2);
      const share = trend.isPoor ? Share.Eighth : open >= effort.allFrom || (trend.isRich && open >= 190) ? Share.All : Share.Half;
      count = listOpen(d, c, first, to, effort.cut, chosen, share);
      exchangeShort(d, c, this.shortLen, count);
      rejoin(d, c, chosen);
      const had = chosen;
      chosen = cover(d, c, trend.perBit, covered, measure(d, c, count, BACK_SHORT), true);
      trend.isPoor = less(chosen, had) * 32 + had < count;
      trend.isRich = !trend.isText && less(chosen, had) * 9 >= len;
      this.openFrom = c.base + to;
    }

    let areChosen = true,
      sooner: Position = 0,
      plainCost = 0;
    const period = chosen * 128 >= len || trend.repeating >= this.repeatsFrom ? findPeriod(d, c) : 0;
    const cost = (repeated: int, literals: int): int => (24 * chosen - 14 * repeated) * trend.perBit + 256 * literals;
    if (chosen !== 0 && trend.repeating === UNKNOWN) trend.repeating = Math.trunc((countRepeats(d, c, chosen) * 384) / chosen);
    if (chosen !== 0 && trend.idle >= 2) sooner = startSooner(d, c, c.anchor + 1);
    else if (chosen !== 0 && (period !== 0 || trend.repeating >= Math.max(this.repeatsFrom, trend.doubt > 128 ? 128 : 0))) {
      if (effort.isHasty && trend.isText) plainCost = cost(countRepeats(d, c, chosen), left);
      areChosen = false;
      chosen = preferRepeats(d, c, period, chosen);
    }
    if (chosen !== 0) {
      numberAndEmit(d, c, areChosen, sooner, chosen);
      if (c.literalsEnd - this.firstLiteral >= this.sampledAt && len === CHUNK) {
        this.sampledAt = c.literalsEnd - this.firstLiteral + 4 * SAMPLE_LEN;
        const bits = bitsPerLiteral(d, w, c.literals.subarray(c.literalsEnd - SAMPLE_LEN));
        trend.perBit = (trend.perBit + Math.trunc(4096 / Math.max(bits, 16))) >> 1;
      }
    }

    if (effort.isHasty) {
      trend.doubt -= bitOf(trend.doubt > 128);
      if (plainCost !== 0) {
        const literals = c.literalsEnd - this.literalsBefore + less(c.base + c.end, c.anchor) - less(c.base + c.start, this.anchorBefore);
        const now = cost(Math.trunc((trend.repeating * chosen) / 256), literals);
        const excess = plainCost < 0 ? 0 : now < 0 ? 160 : Math.min(less(Math.trunc((now * 1024) / plainCost), 864), 160);
        trend.doubt = (trend.doubt + excess) >> 1;
      }
      // What one in 3 positions would have left.
      const narrowly = (open * (8 - bitOf(trend.isCovered) - bitOf(trend.isPoor))) >> 3;
      trend.isPoor =
        narrowly < effort.wideBelow || (open >= 200 && chosen * 128 < len && Math.trunc(from / CHUNK) % 4 !== 0) || this.shortLen === 8;
      trend.isCovered = narrowly < effort.narrowFrom;
      trend.isRich = !this.isSparse(chosen, 72);
    }
    const isCrowded = trend.isDense ? chosen * 8 >= len : open >= 120 && chosen * 12 >= len;
    const hasWords = effort.isHasty && !trend.isText && this.shortLen === 4 && areChosen && isCrowded;
    if (effort.isSingle) trend.isDense = hasWords || (open >= effort.allFrom && chosen * (this.shortLen > 4 ? 32 : 64) >= len);
    else trend.isDense = open >= effort.narrowFrom >> bitOf(trend.isDense) && chosen * 12 >= len;
    const isIdle = isThin ? chosen === 0 && c.end - c.start === len : chosen <= len >> (effort.isHasty && isProbe ? 8 : 9) && open > 240;
    trend.idle = isIdle ? trend.idle + 1 : 0;
    // Nothing else tells what literals are like here.
    if (isIdle && !isThin && len >= SAMPLE_LEN)
      trend.perBit = Math.trunc(4096 / (bitsPerLiteral(d, w, c.bytes.subarray(c.base + c.end - SAMPLE_LEN)) + 10));
    trend.walks =
      !isIdle && this.isSparse(chosen, effort.isHasty ? byRepeats(!areChosen && trend.repeating >= (trend.isText ? 128 : 0), 36, 16) : 48);
    return this.goOn(d, len, count * 4 > tried * 3);
  }

  run(d: D, first: Position): void {
    const c = this.c;
    this.chooseLen(d, first, 0, false);
    this.indexCovered(d, first);
    let from = less(c.anchor, 8);
    for (this.openFrom = from; from + 8 < c.bytes.length;) from = this.step(d, from);
  }
}

/** Adds up to a sequence per 4 bytes and a literal per byte from `start` on, with room for 32 more of each. Where the last match ends */
export function searchInStages(
  d: D,
  bytes: Bytes,
  long: Lasting<u32[]>,
  short: Lasting<u32[]>,
  index: u32,
  maxDistance: u32,
  start: usize,
  sequences: Pinned<Vec<u32>>,
  literals: Pinned<Buf>,
  counts: Lasting<u32[]>,
  given: Lasting<u32[]>,
  recent: [u32, u32, u32],
): usize {
  if (bytes.length < LEN_MIN) return start;
  const c = stagesFor(bytes, long, short, index),
    w = c.w;
  check(w.length >= WORK && counts.length >= 256);
  c.maxDistance = maxDistance;
  c.sequences = sequences.realized(() => 0);
  c.firstSequence = sequences.length;
  c.sequenceCount = 0;
  c.literals = literals.room;
  c.literalsEnd = literals.length;
  c.anchor = start;
  [c.recent, c.second, c.third] = recent;
  for (let i = 0; i < 192; i++) store32(w, COUNTS + 4 * i, counts[i]);
  w.fill(0, MORE, LOCAL);
  trend.read(given);
  if (bytes.length - c.anchor >= LONG_LEN) takeLongMatch(d, c);
  const hasSamples = bytes.length - c.anchor >= SAMPLE_LEN;
  if (hasSamples) lookForText(d, bytes, c.anchor);
  const effort = trend.isText ? forText : plain;
  const looksRandom = trend.repeating === UNKNOWN && trend.idle === 0 && hasSamples && lookAtSamples(d, c, effort);
  new Search(c, effort, literals.length, looksRandom).run(d, start);
  settle(d, w);
  trend.write(given);
  for (let i = 0; i < 192; i++) counts[i] = load32(w, COUNTS + 4 * i);
  literals.length = c.literalsEnd;
  sequences.length += 3 * c.sequenceCount;
  repeats[0] = c.recent;
  repeats[1] = c.second;
  repeats[2] = c.third;
  letGo(c);
  return c.anchor;
}
