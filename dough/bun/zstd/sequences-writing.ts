"use dough";
"use on demand";
// The section of a block that has the sequences
import {
  add,
  and,
  andNot,
  as16,
  as32,
  as64,
  as8,
  chooseBits,
  permute8,
  permute8x2,
  splat8,
  store,
  topBits,
  check,
  evenBlocks,
  gt,
  isInside,
  isZero,
  load,
  load16,
  load32,
  oddBlocks,
  or,
  permute32,
  requires,
} from "dough";
import {
  shlEach32,
  shlEach64,
  shr,
  simd256,
  simd512,
  splat32,
  splat64,
  store16,
  sub,
  sum8,
  u64,
  widenLow16,
  widest,
  zipHigh,
  zipLow,
} from "dough";
import type { Cpu } from "dough";
import { Bits, areNotLong, canPack, endPacking, pack, packShort, startPacking } from "../lz/bits.ts";
import type { Count, Frequencies } from "../lz/packer.ts";
import { Encoding, Kind, MOST_LOG, USUAL_COUNTS, USUAL_LOG } from "./format.ts";
import { buildCells, costWith, describe, firstCell, leastCost, nextCell, normalize, PER_TABLE } from "./fse-writing.ts";
import { Distribution } from "./fse.ts";
import { ALL, HIGH, LOW, PER_STATE, ROWS, STATES, SYMBOLS, TABLES } from "./gathering.ts";

type Three<T> = [T, T, T];
/** By symbol: the rows in use, and those of the usual tables */
const USUAL_ROWS = 384;
const OWN_CELLS = 1024;
const USUAL_CELLS = OWN_CELLS + 3 * PER_TABLE;
const KINDS: Three<Int<0, 2>> = [0, 1, 2];
const BACKWARDS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 16; i++) BACKWARDS[i] = 15 - i;
/** Every other byte, and an order in which the lower halves of the blocks have the first 32 */
const HALVES: Inline<Uint8Array, 128> = new Uint8Array(128);
for (let i = 0; i < 64; i++) {
  HALVES[i] = 2 * i;
  HALVES[64 + i] = (i & 7) | ((i & 48) >> 1) | ((i & 8) << 2);
}
const usual: Inline<Uint32Array, 192> = new Uint32Array(192);
const distribution = new Distribution();

export function prepareTables(work: Uint8Array): void {
  check(work.length >= ALL);
  for (const kind of KINDS) {
    distribution.counts.fill(0).set(USUAL_COUNTS[kind]);
    distribution.symbols = USUAL_COUNTS[kind].length;
    distribution.log = USUAL_LOG[kind];
    buildCells(work.subarray(TABLES), USUAL_ROWS + 128 * kind, USUAL_CELLS + PER_TABLE * kind, distribution);
    for (let i = 0; i < 64; i++) usual[64 * kind + i] = Math.abs(distribution.counts[i]);
  }
}

/** Notes the rows for the symbols of each sequence. */
function lookUpRows(work: Uint8Array, count: Count): void {
  requires(work.length >= ALL);
  const most = simd512();
  if (most !== null) return lookUpManyRows(most, work, count);
  for (let i = 0; i < 4 * count; i++) store16(work, ROWS + 2 * i, load16(work, TABLES + 2 * work[SYMBOLS + i]));
}

function lookUpManyRows(most: Cpu<512, "avx2" | "avx512">, work: Uint8Array, count: Count): void {
  "use noinline";
  requires(work.length >= ALL);
  const even = load(most, HALVES, 0),
    odd = add(even, splat8(most, 1)),
    order = load(most, HALVES, 64);
  const part = (at: Int<0, 256>, which: U8<512>): U8<512> =>
    permute8x2(most, load(most, work, TABLES + at), load(most, work, TABLES + at + 64), which);
  const lows: Three<U8<512>> = [part(0, even), part(128, even), part(256, even)],
    highs: Three<U8<512>> = [part(0, odd), part(128, odd), part(256, odd)];
  for (let i = 0; i < count; i += 16) {
    const symbols = permute8(most, load(most, work, SYMBOLS + 4 * i), order);
    const lookUp = (of: Three<U8<512>>): U8<512> =>
      chooseBits(most, topBits(symbols), permute8(most, of[2], symbols), permute8x2(most, of[0], of[1], symbols));
    const low = lookUp(lows),
      high = lookUp(highs);
    store(work, ROWS + 8 * i, zipLow(low, high));
    store(work, ROWS + 8 * i + 64, zipHigh(low, high));
  }
}

function advance(work: Uint8Array, cells: Uint8Array, sequence: int, before: Three<u16>): Three<u16> {
  "use inline";
  check(work.length >= ALL && isInside(sequence, 32768));
  return before.map((cell, kind) => nextCell(cells, load16(work, ROWS + 8 * sequence + 2 * kind), cell)) as Three<u16>;
}

/** Each step waits for the one before it. So the second half starts at a guess, which makes no difference after a while. */
function findStates<W extends Width>(d: Cpu<W>, work: Uint8Array, count: Count, firsts: Three<u16>): void {
  "use noinline";
  requires(work.length >= ALL);
  const cells = work.subarray(TABLES);
  check(cells.length >= ALL - TABLES);
  const half = count < 256 ? 0 : count >> 1;
  let one = firsts,
    other = firsts;
  for (const kind of [0, 1, 2] as const) store16(work, STATES + PER_STATE * kind, firsts[kind]);
  for (let step = 1; step < half; step++) {
    one = advance(work, cells, count - 1 - step, one);
    other = advance(work, cells, count - 1 - half - step, other);
    for (const kind of [0, 1, 2] as const) {
      store16(work, STATES + PER_STATE * kind + 2 * step, one[kind]);
      store16(work, STATES + PER_STATE * kind + 2 * (step + half), other[kind]);
    }
  }
  let step = Math.max(half, 1);
  for (let isMet = false; step < count; step++) {
    if (isMet) {
      step = 2 * half;
      one = other;
      if (step >= count) break;
    }
    const at = step & 32767;
    one = advance(work, cells, count - 1 - at, one);
    isMet = step > half && step + 1 < 2 * half;
    for (const kind of [0, 1, 2] as const) {
      isMet &&= load16(work, STATES + PER_STATE * kind + 2 * at) >> 4 === one[kind] >> 4;
      store16(work, STATES + PER_STATE * kind + 2 * at, one[kind]);
    }
  }
}

function putExtra(bits: Bits, out: Uint8Array, work: Uint8Array, sequence: Count): void {
  requires(work.length >= ALL);
  const extra = work[SYMBOLS + 4 * sequence + 3] & 63;
  bits.put(out, u64(load32(work, LOW + 4 * sequence)), Math.min(extra, 32));
  if (extra > 32) bits.put(out, u64(load32(work, HIGH + 4 * sequence)), extra - 32);
}

function putSome(bits: Bits, out: Uint8Array, work: Uint8Array, count: Count, from: Count, to: Count): void {
  requires(work.length >= ALL);
  for (let step = Math.max(from, 1); step < to; step++) {
    for (const kind of [Kind.Offset, Kind.MatchLength, Kind.LiteralLength] as const) {
      const at = STATES + PER_STATE * kind + 2 * step;
      const width = work[at] & 15;
      bits.put(out, u64((load16(work, at - 2) >> 4) & ((1 << width) - 1)), width);
    }
    putExtra(bits, out, work, (count - 1 - step) & 32767);
  }
}

function inTurns<W extends Width>(d: Cpu<W>, a: U64<W>, b: U64<W>): [U64<W>, U64<W>] {
  "use inline";
  const low = zipLow(a, b),
    high = zipHigh(a, b);
  const even = evenBlocks(low, high),
    odd = oddBlocks(low, high);
  return d.bytes < 64 ? [even, odd] : [evenBlocks(even, odd), oddBlocks(even, odd)];
}

/** A vector at a time, until they do not fit. It says how far it has come. */
function putMany<W extends Width>(d: Cpu<W, "avx2">, bits: Bits, out: Uint8Array, work: Uint8Array, count: Count, from: Count): Count {
  "use noinline";
  requires(work.length >= ALL);
  const lanes = d.bytes >> 2;
  const backwards = load(d, BACKWARDS, 16 - lanes);
  const lower = splat64(d, 0xffffffffn);
  if (out.length < 128) return from;
  const room = out.length - 127;
  let p = startPacking(d, bits);
  let step: int = from;
  for (; step + lanes <= count && isInside(p.at, room); step += lanes) {
    let value = splat32(d, 0),
      width = value;
    for (const kind of [Kind.Offset, Kind.MatchLength, Kind.LiteralLength] as const) {
      const at = STATES + PER_STATE * kind + 2 * step;
      const more = and(widenLow16(as16(load(d, work, at))), splat32(d, 15));
      const state = shr(widenLow16(as16(load(d, work, at - 2))), 4);
      value = or(value, shlEach32(d, andNot(state, shlEach32(d, splat32(d, 0xffffffff), more)), width));
      width = add(width, more);
    }
    const first = 4 * ((count - lanes - step) & 32767);
    const extra = shr(permute32(d, as32(load(d, work, SYMBOLS + first)), backwards), 24);
    const low = as64(permute32(d, as32(load(d, work, LOW + first)), backwards));
    const both = add(width, extra);
    const lengths = sum8(as8(both));
    const even = or(and(as64(value), lower), shlEach64(d, and(low, lower), and(as64(width), lower)));
    const odd = or(shr(as64(value), 32), shlEach64(d, shr(low, 32), shr(as64(width), 32)));
    if (!isZero(gt(extra, splat32(d, 32)))) break;
    if (areNotLong(d, lengths)) {
      const words = shlEach64(d, or(even, shlEach64(d, odd, and(as64(both), lower))), sub(splat64(d, 64n), lengths));
      p = canPack(d, lengths) ? pack(d, out, p, words, lengths) : packShort(d, out, p, words, lengths);
      continue;
    }
    const ofEven = and(as64(both), lower),
      ofOdd = shr(as64(both), 32);
    if (!areNotLong(d, ofEven) || !areNotLong(d, ofOdd)) break;
    const one = shlEach64(d, even, sub(splat64(d, 64n), ofEven)),
      other = shlEach64(d, odd, sub(splat64(d, 64n), ofOdd));
    const [words, later] = inTurns(d, one, other),
      [widths, laterWidths] = inTurns(d, ofEven, ofOdd);
    p = packShort(d, out, p, words, widths);
    check(isInside(p.at, room + 64));
    p = packShort(d, out, p, later, laterWidths);
  }
  endPacking(d, bits, p);
  return step;
}

/** What a block can repeat */
export class Tables implements Value {
  readonly counts: Inline<Uint32Array, 192> = new Uint32Array(192);
  /** 0 if there is none */
  readonly logs: Inline<Uint8Array, 4> = new Uint8Array(4);
}

const encodings: Inline<Uint8Array, 4> = new Uint8Array(4);
const logs: Inline<Uint8Array, 4> = new Uint8Array(4);

/** How many bits `count` sequences take, about, without the extra bits */
export function chooseTables<W extends Width>(d: Cpu<W>, frequencies: Frequencies, count: Count, last: Tables): int {
  let bits = count < 128 ? 8 : 24;
  for (let kind = 0; kind < 3 && count > 0; kind++) {
    const counts = frequencies.subarray(256 + 64 * kind, 320 + 64 * kind);
    check(counts.length >= 64);
    const [least, different] = leastCost(d, counts, count);
    const log = Math.min(Math.max(30 - Math.clz32(count), 33 - Math.clz32(different), 5), MOST_LOG[kind]);
    const own = different === 1 ? 8 : (least >> 8) + (least >> 14) + different * (log - 2) + 16 + log;
    const plain = usual.subarray(64 * kind),
      before = last.counts.subarray(64 * kind);
    check(plain.length >= 64 && before.length >= 64);
    const basic = costWith(d, counts, plain, USUAL_LOG[kind] & 15) >> 8;
    const repeated = last.logs[kind] === 0 ? -1 : costWith(d, counts, before, last.logs[kind] & 15) >> 8;
    let best = own;
    encodings[kind] = different === 1 ? Encoding.Rle : Encoding.Compressed;
    logs[kind] = different === 1 ? 0 : log;
    if (basic >= 0 && basic <= best) {
      best = basic;
      encodings[kind] = Encoding.Basic;
      logs[kind] = USUAL_LOG[kind];
    }
    if (repeated >= 0 && repeated < best) {
      best = repeated;
      encodings[kind] = Encoding.Repeat;
      logs[kind] = last.logs[kind];
    }
    bits += best + 8;
  }
  return bits;
}

/** It says where the states start. */
function putTable(
  bits: Bits,
  out: Uint8Array,
  work: Uint8Array,
  kind: Int<0, 2>,
  frequencies: Frequencies,
  count: Count,
  last: Tables,
): u16 {
  requires(work.length >= ALL);
  const cells = work.subarray(TABLES);
  check(cells.length >= ALL - TABLES);
  const symbol = work[SYMBOLS + 4 * ((count - 1) & 32767) + kind] & 63;
  const encoding = encodings[kind] as Encoding;
  if (encoding === Encoding.Basic) {
    cells.copyWithin(128 * kind, USUAL_ROWS + 128 * kind, USUAL_ROWS + 128 * kind + 128);
    last.logs[kind] = 0;
    return firstCell(cells, load16(cells, 128 * kind + 2 * symbol), usual[64 * kind + symbol]);
  }
  if (encoding === Encoding.Compressed) {
    const log = Math.min(Math.max(logs[kind], 5), 9);
    widest(d => normalize(d, distribution, frequencies.subarray(256 + 64 * kind, 320 + 64 * kind), Math.max(count, 1), log));
    describe(distribution, bits, out);
    for (let i = 0; i < 64; i++) last.counts[64 * kind + i] = distribution.counts[i];
  } else {
    distribution.log = logs[kind] & 15;
    distribution.symbols = 64;
    for (let i = 0; i < 64; i++) distribution.counts[i] = encoding === Encoding.Repeat ? last.counts[64 * kind + i] : i === symbol ? 1 : 0;
    if (encoding === Encoding.Rle) out[bits.at++] = symbol;
  }
  last.logs[kind] = logs[kind];
  buildCells(cells, 128 * kind, OWN_CELLS + PER_TABLE * kind, distribution);
  return firstCell(cells, load16(cells, 128 * kind + 2 * symbol), distribution.counts[symbol]);
}

/** With the tables that have been chosen */
export function putSequences(bits: Bits, out: Uint8Array, work: Uint8Array, frequencies: Frequencies, count: Count, last: Tables): void {
  requires(work.length >= ALL);
  if (count < 128) bits.put(out, u64(count), 8);
  else if (count < 0x7f00) bits.put(out, u64(((count >> 8) + 128) | ((count & 255) << 8)), 16);
  else bits.put(out, u64(255 | ((count - 0x7f00) << 8)), 24);
  if (count === 0) return;
  bits.put(out, u64((encodings[0] << 6) | (encodings[1] << 4) | (encodings[2] << 2)), 8);
  const one = putTable(bits, out, work, 0, frequencies, count, last);
  const two = putTable(bits, out, work, 1, frequencies, count, last);
  const three = putTable(bits, out, work, 2, frequencies, count, last);
  lookUpRows(work, count);
  widest(d => findStates(d, work, count, [one, two, three]));
  putExtra(bits, out, work, count - 1);
  const most = simd512();
  const more = simd256();
  for (let step: Count = 1; step < count;) {
    if (most !== null) step = putMany(most, bits, out, work, count, step);
    else if (more !== null) step = putMany(more, bits, out, work, count, step);
    const end = more === null ? count : Math.min(step + 16, count);
    putSome(bits, out, work, count, step, end);
    step = end;
  }
  for (const kind of [Kind.MatchLength, Kind.Offset, Kind.LiteralLength] as const) {
    const log = logs[kind] & 15;
    bits.put(out, u64((load16(work, STATES + PER_STATE * kind + 2 * count - 2) >> 4) & ((1 << log) - 1)), log);
  }
  bits.put(out, 1n, 1);
  bits.align(out);
}
