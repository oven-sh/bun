"use dough";
"use on demand";
// What src/highway/deflate.rs calls
import { check, load, load16, load32, loadU16s, loadU32s, requires, store, store16, store32, storeU16s, storeU32s, subarray } from "dough";
import { add, isWithThreads, max16, mulAdd16, shl } from "dough";
import { asciiLength } from "../../simd/utf8.ts";
import { all, all16, halves, matchEnd, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { makeCodes } from "./codes.ts";
import { extend, takeFirst } from "./extend.ts";
import { findRuns, fold, hash, link } from "./hash.ts";
import { Bits, startBlock } from "./header.ts";
import { AT_ONCE, ENDING, LADDER, LAG, LONGEST, NEAREST, NO_SYMBOL, note, sift, spread, SYMBOLS } from "./ladder.ts";
import { BASE, Batch, BEFORE, CANDIDATES, CODES, DISTANCE_COSTS, Finder, FIXED, FOLDED, GIVEN, GUESSED, HEADER, LATEST } from "./layout.ts";
import { EXTRA_BITS, FIXED_BITS, ROOMY } from "./layout.ts";
import { LONG_COSTS, LONGER, MAX_MATCHES, NEAR, newWork, NO_CANDIDATE, NONE, ORIGIN, PRICES, SHORT_COSTS, TOKENS, WORK } from "./layout.ts";
import type { Early, Match, Table } from "./layout.ts";
import { findPath, followPath, MAX_PRICE, setPrices } from "./path.ts";
import { putTokens } from "./put.ts";
import { leavePrepared, takePrepared } from "../../rust/spare.ts";
import { hashSome, measure, takeUseful, thin } from "./samples.ts";
import { putTaken } from "./taken.ts";
import { choose, merge, Segments, stepsOf, walk, walkShort } from "./walk.ts";
import { count, sums, write } from "./write.ts";

function someWork(): Lasting<Uint8Array> {
  const left = takePrepared();
  return left.length === WORK ? left : newWork();
}

class Kit {
  readonly work: Lasting<Uint8Array> = someWork();
  readonly b = new Batch();
  readonly segments = new Segments();
  readonly state = new Bits();
  isBrief = false;
}
let kit: PerThread<Kit | null> = null;

function own(): Kit {
  "use inline";
  return (kit ??= new Kit());
}

/** For a thread that ends */
export function stopParsing(): void {
  if (kit !== null) leavePrepared(kit.work);
  kit = null;
}

function ready(): Lasting<Uint8Array> {
  "use inline";
  return own().work;
}

function gramsFor(d: D, w: Lasting<Uint8Array>, bytes: Lasting<Uint8Array>, table: Table): Lasting<Uint8Array> {
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { b } = own();
  return fold(d, b, w, bytes, table.gramLen) ? w.subarray(FOLDED) : bytes.subarray(BASE + ORIGIN);
}

function copy(d: D, w: Uint8Array, from: Early, to: Early): void {
  requires(w.length >= WORK);
  for (let i = 0; i < 640; i += 32) store(w, to + i, load(d, w, from + i));
}

function take(d: D, w: Uint8Array, frequencies: Lasting<u16[]>): void {
  requires(w.length >= WORK);
  check(frequencies.length >= 320);
  for (let i = 0; i < 320; i += 16) store(w, GIVEN + 2 * i, loadU16s(d, frequencies, i));
}

/** `room` has space for 8 more. */
function handOver(d: D, w: Uint8Array, room: Lasting<u32[]>): void {
  requires(w.length >= WORK);
  const { b } = own();
  const tokens = b.tokens;
  check(tokens + 8 <= room.length);
  for (let i = 0; i < tokens; i += 8) storeU32s(d, room, i, words(d, w, TOKENS + 4 * i));
}

function parseThoroughly(d: D, w: Lasting<Uint8Array>, l: Uint8Array, bytes: Lasting<Uint8Array>, room: Lasting<u32[]>): void {
  "use noinline";
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { b } = own();
  check(l.length >= LADDER);
  const { from, hashed, to, end, tableCount, passes } = b;
  l.fill(255, NEAREST, NEAREST + 32 * from);
  l.fill(NO_SYMBOL, SYMBOLS, SYMBOLS + 16 * from);
  l.fill(0, LONGEST, LONGEST + 8 * (end + AT_ONCE));
  l.fill(255, ENDING, ENDING + 4 * (end + AT_ONCE));
  w.fill(0, LONGER, LONGER + 4 * (hashed + AT_ONCE));
  for (let i = 0; i < tableCount; i++) {
    const found = i % 2 === 0 ? CANDIDATES : LONGER,
      longer = i % 2 === 0 ? LONGER : CANDIDATES;
    hash(d, b, w, bytes, b.tables[i], gramsFor(d, w, bytes, b.tables[i]), found, true, true, false);
    if (b.depth !== 0 && i + 2 === tableCount) link(d, b, w, found);
    store32(w, found + 4 * Math.min(from - 1, hashed), 0);
    w.fill(0, found + 4 * hashed, found + 4 * (hashed + AT_ONCE));
    sift(d, b, w, l, found, longer, i);
  }
  for (let at = from; at < to; at += AT_ONCE) {
    note(d, b, w, l, bytes, at, at < hashed ? tableCount : 0);
    spread(d, l, Math.max(at, from + LAG) - LAG, at + AT_ONCE < to ? at + AT_ONCE - LAG : to);
  }
  const len = to - from;
  const sum = (price: (i: Int<0, 319>) => u16): int => {
    let total = 0;
    for (let i = 0; i < 320; i++) total += Math.imul(load16(w, LATEST + 2 * i), price(i));
    return total;
  };
  const priceIn = (prices: Early, i: Int<0, 319>): u16 => load16(w, prices + 2 * i);
  w.fill(0, LATEST, LATEST + 640);
  for (const byte of bytes.subarray(BASE + from, BASE + to)) store16(w, LATEST + 2 * byte, load16(w, LATEST + 2 * byte) + 1);
  setPrices(d, w, NONE, LATEST, GUESSED);
  const asLiterals = Math.trunc((16 * sum(i => priceIn(GUESSED, i))) / len);
  for (let i = 0; i < 256; i++) {
    store16(w, GUESSED + 2 * i, Math.min((priceIn(GUESSED, i) >> 1) + (asLiterals >> 5) + 8, MAX_PRICE));
  }
  for (let i = 256; i < 288; i++) store16(w, GUESSED + 2 * i, 44);
  let perByte = b.pricePerByte,
    known: Early = GIVEN,
    pass = 1;
  const doMatchesPay = (): boolean => Math.imul(perByte, 63) >> 6 <= asLiterals;
  if (b.isKnown) {
    setPrices(d, w, known, NONE, PRICES);
    perByte = findPath(d, b, w, l, bytes, PRICES, perByte);
  }
  // The input may have changed.
  if (!b.isKnown || !doMatchesPay()) {
    copy(d, w, GUESSED, PRICES);
    perByte = findPath(d, b, w, l, bytes, PRICES, b.pricePerByte);
    known = NONE;
    pass = 0;
  }
  for (; ; pass++) {
    const isGood = pass === 0 || doMatchesPay();
    const first = isGood ? followPath(b, w, l) : 0;
    b.isLinked = b.depth !== 0 && tableCount > 1;
    if (b.isLinked) b.doLinksPay = extend(d, b, w, bytes, first, MAX_MATCHES >> 1, b.tables[tableCount - 2].gramLen, 14);
    putTokens(d, b, w, bytes, first, 0, false);
    handOver(d, w, room);
    if (pass >= passes || b.tokens * 64 > 31 * len + 256 || b.tokens * 64 < Math.imul(pass, len)) break;
    copy(d, w, PRICES, BEFORE);
    count(d, w, subarray(room, 0, b.tokens), false, LATEST);
    setPrices(d, w, known, LATEST, PRICES);
    const change = sum(i => Math.abs(priceIn(BEFORE, i) - priceIn(PRICES, i)));
    if (!isGood || change * (10 * (passes + 1)) < sum(i => priceIn(BEFORE, i))) break;
    perByte = findPath(d, b, w, l, bytes, PRICES, perByte);
  }
  b.pricePerByte = perByte;
}

function hashAll(d: D, w: Lasting<Uint8Array>, bytes: Lasting<Uint8Array>): void {
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { b } = own();
  const last = b.tableCount - 1;
  for (let i = 0; i <= last; i++) {
    const table = b.tables[i];
    const grams = gramsFor(d, w, bytes, table);
    if (last === 0 && table.gramLen <= 4) hash(d, b, w, bytes, table, grams, CANDIDATES, false, true, true);
    else if (last === 0) hash(d, b, w, bytes, table, grams, CANDIDATES, true, true, true);
    else if (i === 0) hash(d, b, w, bytes, table, grams, CANDIDATES, true, true, false);
    else if (i === last) hash(d, b, w, bytes, table, grams, CANDIDATES, true, false, true);
    else hash(d, b, w, bytes, table, grams, CANDIDATES, true, false, false);
  }
}

function findBest(d: D, w: Uint8Array, bytes: Uint8Array, finder: Finder): Match {
  requires(w.length >= WORK && bytes.length >= NEAR);
  const { b, segments } = own();
  if (b.expectsFewMatches || b.hashed - b.from < 1536) walkShort(d, b, w, bytes, segments);
  else walk(d, b, w, bytes, segments);
  if (finder === Finder.Tables && b.depth !== 0) {
    b.isLinked = b.wereTokensFew || 11 * stepsOf(w, segments) + 768 < b.hashed - b.from;
    if (b.isLinked) link(d, b, w, CANDIDATES);
  }
  const matches = merge(d, b, w, bytes, segments);
  const first = choose(d, b, w, matches);
  b.candidates = matches - 1;
  if (b.isLinked) b.doLinksPay = extend(d, b, w, bytes, first, matches, b.tables[b.tableCount - 1].gramLen, 0);
  return first;
}

export function deflateBatch(
  oldest: u32,
  hashFrom: u32,
  hashTo: u32,
  from: u32,
  to: u32,
  end: u32,
  window: u32,
  stamp: u32,
  flags: [boolean, boolean, boolean, boolean, boolean],
): void {
  const { b } = own();
  b.zero = hashFrom - ORIGIN;
  b.from = from - b.zero;
  b.hashed = hashTo - b.zero;
  b.to = to - b.zero;
  b.end = end - b.zero;
  b.history = hashFrom - oldest;
  b.window = window;
  b.stamp = (stamp + hashFrom) >>> 0;
  [b.endsInput, b.expectsFewMatches, b.wereTokensFew, b.isHasty, b.isDense] = flags;
  b.tableCount = b.depth = b.tokens = b.candidates = b.runDistance = 0;
  b.isLinked = b.doLinksPay = false;
}

/** For what is over when it returns, and leaves its memory to the next */
export function deflateBriefly(yes: boolean): void {
  own().isBrief = yes && !isWithThreads();
}

export function deflateRoom(more: usize): usize {
  return more > 0 && own().isBrief ? ROOMY : more;
}

export function deflateTable(entries: Lasting<u32[]>, mask: u32, gramLen: u8): void {
  const { b } = own();
  const table = b.tables[b.tableCount++];
  table.entries = entries;
  table.mask = mask;
  table.gramLen = gramLen;
}

export function deflateLinks(ring: Lasting<u16[]>, mask: u32, linked: u32, depth: u8, didPay: boolean): void {
  const { b } = own();
  b.links = ring;
  b.linkMask = mask;
  b.linked = linked;
  b.depth = depth;
  b.didLinksPay = didPay;
}

export function deflateKnown(d: D, isKnown: boolean, known: Lasting<u16[]>, pricePerByte: u16, passes: u8): void {
  const { b } = own();
  const w = ready();
  check(w.length >= WORK);
  if (isKnown) take(d, w, known);
  b.isKnown = isKnown;
  b.pricePerByte = pricePerByte;
  b.passes = passes;
}

/** How many tokens it has put in `room` */
export function deflateParse(
  d: D,
  window: Lasting<Uint8Array>,
  finder: Finder,
  distances: Uint8Array,
  short: Uint8Array,
  long: Uint8Array,
  ladder: Uint8Array,
  room: Lasting<u32[]>,
): u32 {
  const { b } = own();
  const w = ready(),
    bytes = window.subarray(b.zero - BASE);
  check(w.length >= WORK && bytes.length >= NEAR);
  w.set(distances, DISTANCE_COSTS);
  w.set(short, SHORT_COSTS);
  w.set(long, LONG_COSTS);
  if (finder !== Finder.Gaps && finder !== Finder.Samples)
    for (let i = 0; i < 4 * ORIGIN; i += 32) store(w, CANDIDATES + i, all(d, NO_CANDIDATE));
  if (finder === Finder.Runs) findRuns(d, b, w, bytes);
  else if (finder === Finder.Tables) hashAll(d, w, bytes);
  if (finder === Finder.Everything && b.from < b.to) {
    parseThoroughly(d, w, ladder, bytes, room);
    return b.tokens;
  }
  let first: Match = 0;
  if (finder === Finder.Gaps) {
    first = b.tables[0].gramLen > 4 ? takeFirst(d, b, w, bytes, true) : takeFirst(d, b, w, bytes, false);
  } else if (finder === Finder.Samples) {
    if (b.isDense) hashSome(d, b, w, bytes, 2);
    else hashSome(d, b, w, bytes, 4);
  } else if (finder !== Finder.Nothing && finder !== Finder.Everything && b.from < b.hashed) {
    first = findBest(d, w, bytes, finder);
  }
  if (finder === Finder.Samples && b.from < b.hashed) {
    const found = thin(d, b, w, b.isDense ? 2 : 4);
    measure(d, b, w, bytes, found);
    b.candidates = found;
    putTaken(d, b, w, bytes, takeUseful(d, w, found, (w[DISTANCE_COSTS + 7] >> 4) + 1));
  } else {
    putTokens(d, b, w, bytes, first, b.endsInput ? 0 : b.end, b.isHasty);
  }
  handOver(d, w, room);
  return b.tokens;
}

export const deflatePosition = (): u32 => own().b.zero + own().b.position;
export const deflateCandidates = (): u32 => own().b.candidates;
export const deflateRunDistance = (): u32 => own().b.runDistance;
export const deflateIsLinked = (): boolean => own().b.isLinked;
export const deflateDidLinksPay = (): boolean => own().b.doLinksPay;
export const deflatePricePerByte = (): u16 => own().b.pricePerByte;

export function deflateEndOfRun(d: D, bytes: Uint8Array, at: usize, end: usize, distance: usize): u32 {
  return matchEnd(d, bytes, at, distance, end);
}

export function deflateCount(d: D, tokens: Lasting<u32[]>, frequencies: Lasting<u16[]>): void {
  const w = ready();
  check(w.length >= WORK && frequencies.length >= 320);
  count(d, w, tokens, false, GIVEN);
  for (let i = 0; i < 320; i += 16) storeU16s(d, frequencies, i, halves(d, w, GIVEN + 2 * i));
}

/** Looks at a quarter of the tokens. All symbols that may be among the others count as used. */
export function deflateCountRoughly(d: D, tokens: Lasting<u32[]>, input: Uint8Array, frequencies: Lasting<u16[]>): true | null {
  if (tokens.length === 0 || tokens.length >= 87 * 49) return null;
  const w = ready();
  check(w.length >= WORK && frequencies.length >= 320);
  count(d, w, tokens, true, GIVEN);
  for (let i = 0; i < 320; i += 16) storeU16s(d, frequencies, i, max16(shl(halves(d, w, GIVEN + 2 * i), 2), all16(d, 1)));
  frequencies[286] = frequencies[287] = frequencies[318] = frequencies[319] = 0;
  if (asciiLength(input) === input.length) frequencies.fill(0, 128, 256);
  return true;
}

export function deflateFixedBits(d: D, frequencies: Lasting<u16[]>): u32 {
  const w = ready();
  check(w.length >= WORK && frequencies.length >= 320);
  let total = all(d, 0);
  for (let i = 0; i < 320; i += 16) total = add(total, mulAdd16(loadU16s(d, frequencies, i), halves(d, w, FIXED_BITS + 2 * i)));
  return sum(total);
}

export function deflateExtraBits(d: D, frequencies: Lasting<u16[]>): u32 {
  const w = ready();
  check(w.length >= WORK && frequencies.length >= 320);
  let total = all(d, 0);
  for (let i = 0; i < 64; i += 16) total = add(total, mulAdd16(loadU16s(d, frequencies, 256 + i), halves(d, w, EXTRA_BITS + 2 * i)));
  return sum(total);
}

/** In bits */
export function deflateLength(d: D, tokens: Lasting<u32[]>, first: Lasting<u32[]>, second: Lasting<u32[]>): u32 {
  check(first.length >= 512 && second.length >= 512);
  let bits: u32 = 0;
  for (const token of tokens) bits = (bits + (first[token & 511] & 31) + (second[token >>> 23] & 31)) >>> 0;
  return bits;
}

/** How many literals are not ASCII */
export function deflateUpperHalf(d: D, frequencies: Lasting<u16[]>): u16 {
  check(frequencies.length >= 320);
  let total = all(d, 0);
  for (let i = 128; i < 256; i += 16) total = add(total, mulAdd16(loadU16s(d, frequencies, i), all16(d, 1)));
  return sum(total) & 0xffff;
}

/** For literals, lengths and distances */
export function deflateSum(d: D, frequencies: Lasting<u16[]>): [[u32, u32, u32], [u32, u32, u32], [u32, u32, u32]] {
  const w = ready();
  check(w.length >= WORK);
  take(d, w, frequencies);
  return [sums(d, w, GIVEN, 256), sums(d, w, GIVEN + 512, 32), sums(d, w, GIVEN + 576, 32)];
}

export function deflateMakeCodes(d: D, frequencies: Lasting<u16[]>): u32 {
  const w = ready();
  check(w.length >= WORK);
  take(d, w, frequencies);
  return makeCodes(d, w);
}

export const deflateBits = (): u64 => own().state.value;
export const deflateBitCount = (): usize => own().state.count;

export function deflateStartBlock(d: D, bits: u64, bitCount: usize): Lasting<Uint8Array> {
  const { state } = own();
  const w = ready();
  check(w.length >= WORK);
  state.value = bits;
  state.count = bitCount & 15;
  return w.subarray(HEADER, HEADER + startBlock(d, w, state));
}

export function deflateHasFixedCodes(): boolean {
  return load32(ready(), FIXED + 4096) !== 0;
}

export function deflateSetFixedCodes(d: D, first: Lasting<u32[]>, second: Lasting<u32[]>, endOfBlock: u32): void {
  const w = ready();
  check(w.length >= WORK && first.length >= 512 && second.length >= 512);
  for (let i = 0; i < 512; i += 8) {
    store(w, FIXED + 4 * i, loadU32s(d, first, i));
    store(w, FIXED + 2048 + 4 * i, loadU32s(d, second, i));
  }
  store32(w, FIXED + 4096, endOfBlock);
}

/** More than there is room for if it does not fit */
export function deflateWrite(d: D, tokens: Lasting<u32[]>, isFixed: boolean, out: Uint8Array, bits: u64, bitCount: usize): usize {
  const { state } = own();
  const w = ready();
  check(w.length >= WORK);
  state.value = bits;
  state.count = bitCount & 15;
  const written = write(d, w, tokens, isFixed ? FIXED : CODES, out, state);
  return written < 0 ? out.length + 1 : written;
}
