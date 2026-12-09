"use dough";
// What symbols are likely to cost, going by the commands so far
import { add, addFloats, addSaturated16, and, andNot, as32, as8, at128, bitsOf32, blocksBefore, floatBits, floatOf32, int } from "dough";
import { join, load16, load32, loadSplat32, low, maxSigned32, minSigned32, mulFloats, mulHigh16, pack32, permute32, pick32 } from "dough";
import { repeat, requires, shl, shr, shrSigned, slide, splat32, store, store16, store32, sub, u32x4, u64, unzip64 } from "dough";
import { widenHigh16, widenLow16 } from "dough";
import { clamp, log2 } from "../brotli/costs.ts";
import { all, all16, four, halves, signed32, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { AFTER_COPY, ANY_LITERALS, BIT, BY_CODE, BY_LENGTH, CELLS, CELLS_OF_ROWS, CODES, COMMAND_COUNTS } from "./layout.ts";
import { DISTANCE_COUNTS, DISTANCE_TOTALS, DISTANCES, FREE_BITS, GUESSES, INSERT_CODES, INSERT_EXTRA, INSERTS, KINDS } from "./layout.ts";
import { LITERAL_COSTS, LITERAL_COUNTS, LITERAL_TOTALS, LOCAL, LOG2_TOTALS, LONGER_RUNS, MADE_UP, MARGINS, PRIORS } from "./layout.ts";
import { ROWS, RUN_COUNT, RUNS, USED, WORK } from "./layout.ts";
import type { Paths, Position } from "./layout.ts";

const PRIOR_WEIGHT = 60;
const PRIOR_BITS = 9;
const GUESSED = 60;
const OTHER_DISTANCE = 35;

function single(x: number): f32 {
  "use inline";
  return Math.fround(x);
}

function float(w: Uint8Array, at: Int<0, 170000>): f32 {
  "use inline";
  requires(w.length >= WORK);
  return floatOf32(load32(w, at));
}

function raise(w: Uint8Array, at: Int<0, 170000>, by: f32): void {
  "use inline";
  requires(w.length >= WORK);
  store32(w, at, bitsOf32(single(+float(w, at) + +by)));
}

function log2Of(value: f32): i32 {
  const bits = bitsOf32(value) | 0;
  const quarter = (bits & 0x7fffff) >> 2;
  return (bits + Math.min(quarter + 83886, 0x200000 - quarter, 671088)) | 0;
}

export function forgetContexts(p: Paths): void {
  const w = p.w;
  for (let i = 0; i < 64; i++) {
    if (load32(w, LITERAL_TOTALS + 4 * i) !== 0) w.fill(0, LITERAL_COUNTS + 512 * i, LITERAL_COUNTS + 512 * i + 512);
    store32(w, LITERAL_TOTALS + 4 * i, 0);
  }
  p.literalsDue = 0;
}

export function resetModel(p: Paths): void {
  forgetContexts(p);
  p.w.fill(0, ANY_LITERALS, MARGINS);
  p.w.fill(0, DISTANCES, DISTANCES + 2048);
  p.w.fill(0, USED, USED + 512);
  store32(p.w, MARGINS + 4 * MADE_UP, 0);
  p.interest = 0;
  p.newLiterals = p.newCommands = p.commandsDue = 0;
}

/** Makes up for what has faded of it. */
export function guess(p: Paths, w: Uint8Array, isText: boolean): void {
  requires(w.length >= WORK);
  const from = isText ? GUESSES + 1024 : GUESSES,
    madeUp = float(w, MARGINS + 4 * MADE_UP),
    weight = single(1 + +p.interest);
  const missing = single(+weight - +single(+madeUp / GUESSED));
  if (+madeUp === 0) w.copyWithin(MARGINS, from, from + 1024);
  else if (missing > single(0.5 * +weight)) for (let i = 0; i < 1024; i += 4) raise(w, MARGINS + i, single(+float(w, from + i) * +missing));
  w.fill(255, USED, USED + 64);
}

/** The context is above the 8 bits. */
export function addLiteral(w: Uint8Array, tagged: Int<0, 16383>): void {
  "use inline";
  requires(w.length >= WORK);
  const count = LITERAL_COUNTS + 2 * tagged,
    total = LITERAL_TOTALS + 4 * (tagged >> 8),
    any = ANY_LITERALS + 2 * (tagged & 255);
  store16(w, count, (load16(w, count) + 1) & 0xffff);
  store32(w, total, (load32(w, total) + 1) >>> 0);
  store16(w, any, Math.min(load16(w, any) + 8, 0xffff));
}

export function addCommand(p: Paths, w: Uint8Array, symbol: Int<0, 703>, context: Int<0, 3>, distanceSymbol: Int<0, 127>): void {
  "use inline";
  requires(w.length >= WORK);
  const weight = single(1 + +p.interest),
    cell = CELLS + 4 * (symbol >> 3);
  const kind = w[cell];
  raise(w, COMMAND_COUNTS + 4 * symbol, weight);
  raise(w, MARGINS + 4 * kind, weight);
  raise(w, MARGINS + 4 * w[cell + 1], weight);
  raise(w, MARGINS + 4 * ((w[cell + 2] | (symbol & 7)) & 255), weight);
  const ofDistance = kind === KINDS ? weight : single(0);
  raise(w, DISTANCE_COUNTS + 16 * distanceSymbol + 4 * context, ofDistance);
  raise(w, DISTANCE_TOTALS + 4 * context, ofDistance);
  raise(w, MARGINS + 4 * distanceSymbol, ofDistance);
  store32(w, USED + 4 * distanceSymbol, 0xffffffff);
}

/** For `priced` */
export function countOf(w: Uint8Array, tagged: Int<0, 16383>): u32 {
  "use inline";
  requires(w.length >= WORK);
  const count = (load16(w, LITERAL_COUNTS + 2 * tagged) << PRIOR_BITS) + load16(w, PRIORS + 2 * (tagged & 255));
  return (count + load32(w, LOG2_TOTALS + 4 * (tagged >> 8))) >>> 0;
}

/** From 1 to 12 bits */
export function priced(d: D, both: u32x8): u32x8 {
  "use inline";
  const rough = sub(add(shr(both, 24), all(d, (127 + 9) * 16)), shr(floatBits(and(both, all(d, 0xffffff))), 19));
  return shl(clamp(d, rough, 16, 12 * 16), FREE_BITS);
}

/** Their sum */
export function priceBatch(d: D, w: Uint8Array): u32 {
  "use inline";
  requires(w.length >= WORK);
  let sums = all(d, 0);
  for (let i = 0; i < 256; i += 32) {
    const cost = priced(d, words(d, w, LITERAL_COSTS + i));
    store(w, LITERAL_COSTS + i, cost);
    sums = add(sums, cost);
  }
  return sum(sums);
}

function sumOfCounts(d: D, w: Uint8Array, at: Int<0, 160000>): u32 {
  "use inline";
  requires(w.length >= WORK);
  let sums = all(d, 0);
  for (let i = 0; i < 512; i += 32) {
    const pairs = words(d, w, at + i);
    sums = add(sums, add(and(pairs, all(d, 0xffff)), shr(pairs, 16)));
  }
  return sum(sums);
}

function setLiteralCosts(d: D, p: Paths, w: Uint8Array, ahead: Uint8Array): void {
  "use noinline";
  requires(w.length >= WORK);
  const total = sumOfCounts(d, w, ANY_LITERALS) & 0xffffff;
  p.literalBias = Math.trunc(2400 / (480 + total)) - 3;
  for (let i = 0; i < 64; i++) {
    if (load32(w, LITERAL_TOTALS + 4 * i) <= 4096) continue;
    const counts = LITERAL_COUNTS + 512 * i;
    for (let k = 0; k < 512; k += 32) store(w, counts + k, shr(halves(d, w, counts + k), 1));
    store32(w, LITERAL_TOTALS + 4 * i, sumOfCounts(d, w, counts));
  }
  for (let i = 0; i < 1024; i += 32) store(w, LOCAL + i, all(d, 0));
  for (const byte of ahead) store32(w, LOCAL + 4 * byte, (load32(w, LOCAL + 4 * byte) + 1) >>> 0);
  const floor = ahead.length === 0 ? 4 : 1;
  const everything = 2 * (total + (ahead.length & 1023)) + floor * 256;
  const spare = Math.clz32(everything) & 31;
  const scale = all16(d, int(((60n << 41n) / u64(((everything << spare) >>> 0) + 0)) & 0xffffn)),
    faded = all16(d, total > 8 * 3000 ? 0xffff : 0);
  for (let i = 0; i < 256; i += 16) {
    const count = halves(d, w, ANY_LITERALS + 2 * i);
    const share = (wide: u32x8, at: u8): u32x8 => shr(shl(add(shl(add(wide, words(d, w, LOCAL + 4 * at)), 1), all(d, floor)), spare), 16);
    store(w, PRIORS + 2 * i, mulHigh16(unzip64(pack32(share(widenLow16(count), i), share(widenHigh16(count), i + 8))), scale));
    store(w, ANY_LITERALS + 2 * i, sub(count, and(shr(addSaturated16(count, all16(d, 3)), 2), faded)));
  }
  p.newLiterals = 0;
  p.literalsDue = Math.min(Math.max(total >> 5, 24), 512);
}

function rescale(p: Paths, w: Uint8Array): void {
  "use cold";
  requires(w.length >= WORK);
  const factor = single(1 / +single(1 + +p.interest));
  p.interest = 0;
  for (let at = COMMAND_COUNTS; at < USED; at += 4) {
    if (!(float(w, at) < single(0.001))) store32(w, at, bitsOf32(single(+float(w, at) * +factor)));
  }
}

/** From 1 to 13 bits */
function symbolCosts(d: D, counts: u32x8, priors: u32x8, factors: u32x8, log2Totals: u32x8): u32x8 {
  "use inline";
  const weighed = addFloats(counts, mulFloats(priors, factors));
  return shl(clamp(d, shrSigned(sub(add(log2Totals, all(d, 1 << 18)), log2(d, weighed)), 19), 16, 13 * 16), FREE_BITS);
}

/** The symbols from `first` to `last` have only just come within reach. `growth` is what is left of the input, relative to what is done. */
function setDistanceCosts(d: D, p: Paths, w: Uint8Array, symbols: u8, first: int, last: u8, growth: f32): void {
  "use inline";
  requires(w.length >= WORK);
  const weight = single(1 + +p.interest);
  const contextWeight = single(300 * +weight);
  const scale = all(d, bitsOf32(single(+contextWeight / +float(w, MARGINS + 4 * KINDS))));
  const log2Totals = log2(d, addFloats(repeat(d, four(d, w, DISTANCE_TOTALS)), all(d, bitsOf32(contextWeight))));
  let total = single(0);
  for (let i = 0; i < 16; i += 4) total = single(+total + +float(w, DISTANCE_TOTALS + i));
  const expected = single(+single(+single(OTHER_DISTANCE * +single(0.001)) * +single(+single(+total / +weight) + 4)) * +growth);
  const firstUse = all(d, (+single(+single(56 / +single(1 + +expected)) + 0.5) | 0) << FREE_BITS);
  const end = Math.min((symbols + 1) >> 1, 64);
  for (let pair = 0; pair < end; pair++) {
    const spread = (at: Int<0, 170000>): u32x8 => join(d, loadSplat32(at128(d), w, at), loadSplat32(at128(d), w, at + 4));
    const costs = symbolCosts(d, words(d, w, DISTANCE_COUNTS + 32 * pair), scale, spread(MARGINS + 8 * pair), log2Totals);
    store(w, DISTANCES + 32 * pair, add(costs, andNot(firstUse, spread(USED + 8 * pair))));
  }
  for (let symbol = Math.max(first, 24); symbol < Math.min(symbols, last + 1, 128); symbol++) {
    const at = DISTANCES + 16 * symbol;
    store(w, at, minSigned32(four(d, w, at), add(four(d, w, at - 32), splat32(at128(d), BIT >> 2))));
  }
}

const SYMBOL_COSTS = LOCAL;
const SHARES = SYMBOL_COSTS + 4 * 704;
const EXACTLY = SHARES + 256;
const AT_LEAST = EXACTLY + 256;

/** With the extra bits, from what the symbols for the 24 copy codes cost */
function setCopyCosts(d: D, w: Uint8Array, row: Int<0, 31>): void {
  "use inline";
  requires(w.length >= WORK);
  const extra = all(d, w[INSERT_EXTRA + row] << 15);
  // What was never needed so far would otherwise never be tried.
  const withBits = (before: u32x8, symbols: u32x8, extraBits: u32x8): u32x8 => {
    const neighbors = add(as32(slide(as8(blocksBefore(before, symbols)), as8(symbols), 12)), all(d, 3 * BIT));
    return add(minSigned32(symbols, neighbors), add(shl(extraBits, 15), extra));
  };
  const cell = (n: Int<0, 2>): u32x8 => words(d, w, SYMBOL_COSTS + 32 * (w[CELLS_OF_ROWS + 3 * row + n] & 127));
  const a = cell(0),
    b = cell(1),
    c = add(cell(2), all(d, row >= CODES ? load32(w, DISTANCES + 12) : 0));
  const first = withBits(all(d, 0x3fffffff), a, all(d, 0)),
    second = withBits(a, b, join(d, u32x4(1, 1, 2, 2), u32x4(3, 3, 4, 4))),
    third = withBits(b, c, join(d, u32x4(5, 5, 6, 7), u32x4(8, 9, 10, 24)));
  const byCode = BY_CODE + 4 * CODES * row,
    byLength = BY_LENGTH + 512 * row;
  store(w, byCode, first);
  store(w, byCode + 32, second);
  store(w, byCode + 64, third);
  store(w, byLength + 8, first);
  store(w, byLength + 40, permute32(d, second, join(d, u32x4(0, 0, 1, 1), u32x4(2, 2, 2, 2))));
  store(w, byLength + 72, pick32(low(second), 3, 3, 3, 3));
  store(w, byLength + 88, permute32(d, second, all(d, 4)));
  store(w, byLength + 120, permute32(d, second, all(d, 5)));
  for (const at of [38, 46] as const) store(w, byLength + 4 * at, permute32(d, second, all(d, 6)));
  for (const at of [54, 62] as const) store(w, byLength + 4 * at, permute32(d, second, all(d, 7)));
  for (const at of [70, 78, 86, 94] as const) store(w, byLength + 4 * at, permute32(d, third, all(d, 0)));
  for (const at of [102, 110, 118, 120] as const) store(w, byLength + 4 * at, permute32(d, third, all(d, 1)));
}

function setCommandCosts(d: D, p: Paths, w: Uint8Array, distanceSymbols: u8, first: int, last: u8, growth: f32): void {
  "use noinline";
  requires(w.length >= WORK);
  setDistanceCosts(d, p, w, distanceSymbols, first, last, growth);
  const weight = single(1 + +p.interest);
  const jointWeight = single(300 * +weight),
    inserts = MARGINS + 4 * INSERTS;
  const other = float(w, MARGINS + 4 * KINDS),
    same = float(w, MARGINS + 4 * KINDS + 4);
  const total = single(+other + +same);
  const log2Total = all(d, log2Of(single(+single(+total - +float(w, MARGINS + 4 * MADE_UP)) + +jointWeight)));
  const factor = (count: f32): u32x8 => all(d, bitsOf32(single(+jointWeight / +single(+total * +count))));
  for (const i of [0, 32, 64, 192, 224] as const) store(w, SHARES + i, mulFloats(words(d, w, inserts + i), factor(other)));
  for (const i of [96, 128, 160] as const) store(w, SHARES + i, mulFloats(words(d, w, inserts + i), factor(same)));
  for (let i = 0; i < 88; i++) {
    const copies = words(d, w, MARGINS + 32 * (w[CELLS + 4 * i + 2] >> 3)),
      share = loadSplat32(d, w, SHARES + 4 * (w[CELLS + 4 * i + 1] & 63));
    store(w, SYMBOL_COSTS + 32 * i, symbolCosts(d, words(d, w, COMMAND_COUNTS + 32 * i), copies, share, log2Total));
  }
  for (let row = 0; row < ROWS; row++) setCopyCosts(d, w, row);
  const backwards = join(d, u32x4(7, 6, 5, 4), u32x4(3, 2, 1, 0));
  for (let i = 0; i < 512; i += 32) store(w, AFTER_COPY + i, permute32(d, words(d, w, BY_LENGTH + 480 - i), backwards));
  let left = total;
  for (let length = 0; length < RUN_COUNT; length++) {
    const code = w[INSERT_CODES + length] & 15;
    const share = floatOf32((0x3f800000 - (w[INSERT_EXTRA + code] << 23)) >>> 0);
    const exactly = single(+single(+float(w, inserts + 4 * code) + +float(w, inserts + 4 * (CODES + code))) * +share);
    store32(w, EXACTLY + 4 * length, bitsOf32(exactly));
    store32(w, AT_LEAST + 4 * length, bitsOf32(left));
    left = single(+left - +exactly);
  }
  for (let i = 0; i < 256; i += 32) {
    const exactly = log2(d, words(d, w, EXACTLY + i));
    const atLeast = maxSigned32(log2(d, words(d, w, AT_LEAST + i)), exactly);
    store(w, RUNS + i, sub(atLeast, shrSigned(sub(atLeast, exactly), 3)));
  }
  const none = add(loadSplat32(d, w, RUNS), all(d, 1 << 18));
  for (let i = 0; i < 256; i += 32) store(w, RUNS + i, shl(shrSigned(sub(none, words(d, w, RUNS + i)), 19), FREE_BITS));
  for (let i = 0; i < 256; i += 32) store(w, LONGER_RUNS + i, sub(words(d, w, RUNS + i + 4), words(d, w, RUNS + i)));
  store32(w, LONGER_RUNS + 252, 0);
  p.interest = single(+p.interest + +single(+single(+weight * +single(p.newCommands)) / 5000));
  if (p.interest > single(65536)) rescale(p, w);
  p.newCommands = 0;
  p.commandsDue = Math.min(Math.max((Math.min(+single(+total / +weight), 4096) | 0) >> 2, 16), 512);
}

export function bitsFor(distance: u32): Int<0, 31> {
  "use inline";
  return (30 - Math.clz32((distance + 3) | 4)) & 31;
}

export function symbolFor(distance: u32, bits: Int<0, 31>): Int<0, 127> {
  "use inline";
  return (12 + 2 * bits + ((distance + 3) >>> bits)) & 127;
}

/** `data` is what is left of the block. */
export function setPrices(d: D, p: Paths, w: Uint8Array, data: Uint8Array, position: Position): void {
  requires(w.length >= WORK);
  if (p.newLiterals >= p.literalsDue) setLiteralCosts(d, p, w, data.subarray(0, p.literalsDue < 128 ? 512 : 0));
  const bias = all(d, p.literalBias - 127 * 16);
  for (let i = 0; i < 256; i += 32) {
    store(w, LOG2_TOTALS + i, shl(add(shr(floatBits(add(words(d, w, LITERAL_TOTALS + i), all(d, PRIOR_WEIGHT))), 19), bias), 24));
  }
  if (p.newCommands < p.commandsDue) return;
  const symbol = (distance: Position): Int<0, 127> => symbolFor(distance >>> 0, bitsFor(distance >>> 0));
  const growth = single(+single(+single(p.end - position) / +single(position + 64)) + (p.isLast ? 0 : 100));
  const symbols = symbol(p.maxCopyDistance(p.end) + (1 << 18)) + 1;
  setCommandCosts(d, p, w, symbols, symbol(Math.min(position, p.maxBackward)) - 2, symbol(Math.min(p.end, p.maxBackward)), growth);
}

export function byCode(w: Uint8Array, row: Int<0, 31>, code: Int<0, 23>): i32 {
  "use inline";
  requires(w.length >= WORK);
  return signed32(w, BY_CODE + 4 * (CODES * row + code));
}
