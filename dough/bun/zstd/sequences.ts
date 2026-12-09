"use dough";
"use on demand";
// Groups of sequences go through three stages: find their bits, work out their numbers, and copy. From highway/unzstd/sequences
import {
  add, and, andNot, as32, as64, as8, blend32, blocksBefore, check, eq, evens32, gtSigned, int, isInside, join, load, load16, load32,
  load64, loadSplat32, low, min32, mul, oddBlocks, odds32, opaque, or, pack32, partOf, willWrite,
} from "dough";
import {
  permute32, pick32, prefetch, repeat, requires, shl, shlEach32, shr, shrEach32, simd128, simd256, slide, splat32, store, store32,
  store64, sub,
} from "dough";
import { topBits, u16x8, u64, wrapU64, zipHigh, zipLow } from "dough";
import type { Cpu } from "dough";
import { copyExactly, copyMatch, OVERRUN } from "../lz/copy.ts";
import { EXTRA, Kind, PREFIX } from "./format.ts";
import { bitsAt, bitsBelowMark } from "./fse.ts";
import type { Distribution } from "./fse.ts";
import {
  ASIDE, BITS, BLOCK, ENDS, LITERAL_LENGTHS, LITERALS, MATCH_LENGTHS, OFFSETS, RECORD, SOURCES, STARTS, SUMS, WORK,
} from "./work.ts";

type State = Int<0, 327671>;
type Record = Int<0, 352>;
const OLDER = ASIDE;
const TURNS = ASIDE + 8;
const LAST_ROWS = ASIDE + 16;
const GROUP = 8;
const LOADED = 56;
/** What an eighth of the lowest byte of a sum is if all that has been loaded is left, and 1 */
const STEP = 23;
/** With so much room for output, it goes faster. */
export const SLACK = 65536 + 64;
const LONG = 4095;
/** With fewer, it does not pay to work in groups. */
const FEW = 300;
/** How far ahead the output is asked for */
const AHEAD = 1024;

/**
 * A row has, from the lowest byte: how many bits it takes less than its allowance, the same for those that are not for the next state, and
 * in two bytes where the rows are among which these choose. The upper half tells the number, and at the top the bits for the next state.
 * In the sum of three, the highest bit of the lowest byte is set if they take no more than has been loaded, and that of the next one if
 * the numbers take 30 bits at most and the lengths are moderate.
 */
const FIXED: Inline<BigUint64Array, 192> = new BigUint64Array(192);
const spared = (code: u8): int => (32 - ((PREFIX[code] + 1) << EXTRA[code] > 2048 ? 31 : EXTRA[code])) << 8;
for (let i = 0; i < 64; i++) {
  FIXED[i] = u64((64 - EXTRA[i]) | spared(i)) | (u64(EXTRA[i] | (PREFIX[i] << 15)) << 32n);
  FIXED[64 + i] = u64((LOADED - EXTRA[64 + i]) | ((94 - EXTRA[64 + i]) << 8)) | (u64(EXTRA[64 + i] << 10) << 32n);
  FIXED[128 + i] = u64((64 - EXTRA[128 + i]) | spared(128 + i)) | (u64((EXTRA[128 + i] << 5) | (PREFIX[128 + i] << 19)) << 32n);
}
const IS_LOADED = 0x80n;
const IS_MODERATE = 0x8000n;

/** By a rank from 1 on in `log + 1` bits, with a bit above them: what it adds to a row */
const TRANSITIONS: Inline<BigUint64Array, 2048> = new BigUint64Array(2048);
for (let index = 2; index < 2048; index++) {
  const log = 30 - Math.clz32(index), rank = index - (2 << log), bits = log - 31 + Math.clz32(rank | 1);
  TRANSITIONS[index] = wrapU64(u64(((rank << bits) & ((1 << log) - 1)) << 19) - u64(bits) + (u64(bits) << 60n));
}

/**
 * By which of four repeat which: where among four new offsets and the three before are theirs, and the three after them, with four bits
 * each
 */
const ORDERS: Inline<Uint8Array, 1024> = new Uint8Array(1024);
for (let index = 0; index < 256; index++) {
  let [a, b, c, order] = [4, 5, 6, 0];
  for (let i = 0; i < 4; i++) {
    const which = (index >> (2 * i)) & 3;
    [a, b, c] = which === 0 ? [i, a, b] : which === 1 ? [a, b, c] : which === 2 ? [b, a, c] : [c, a, b];
    order |= a << (4 * i);
  }
  store32(ORDERS, 4 * index, (order | (a << 16) | (b << 20) | (c << 24)) >>> 0);
}
const NIBBLES: Inline<Uint32Array, 8> = new Uint32Array([0, 4, 8, 12, 16, 20, 24, 28]);
/** By symbol: of the states from the first on, and from the last on */
const ranks: PerThread<Inline<Uint16Array, 128>> = new Uint16Array(128);
const starts: PerThread<Inline<BigUint64Array, 64>> = new BigUint64Array(64);

/** After the rows of match lengths comes whether so many take two vectors that it pays to copy two for all. */
export function buildTable(work: Uint8Array, table: Int<0, 16384>, kind: Kind, from: Distribution): void {
  requires(work.length >= WORK);
  const { log, sorted } = from, stride = from.arrange(), last = ((1 << log) - 1) & 511;
  let long = 0;
  for (let i = 0; i < from.symbols && i < 64; i++) {
    const count = Math.abs(from.counts[i]);
    ranks[i] = count + (2 << log);
    ranks[64 + i] = 2 * count + (2 << log);
    starts[i] = FIXED[64 * (kind & 3) + i] + u64(table << 16);
    // One row of a small table says little.
    if (i >= 30 && i < 40) long += log <= 6 && count > 0 ? count - 1 : count;
  }
  // From both ends, as rows with the same symbol wait for each other
  for (let low = 0, at = 0; low <= last >> 1; low++) {
    const one = sorted[at & last] & 63;
    store64(work, table + 8 * low, wrapU64(starts[one] + TRANSITIONS[ranks[one]++ & 2047]));
    at = (at + stride) & 511;
    const other = sorted[-at & last] & 63;
    store64(work, table + 8 * (last - low), wrapU64(starts[other] + TRANSITIONS[--ranks[64 + other] & 2047]));
  }
  work[table + 8 * last + 8] = Number(Math.imul(24, long) >> log !== 0);
}

export function buildRleTable(work: Uint8Array, table: Int<0, 16384>, kind: Kind, symbol: u8): void {
  requires(work.length >= WORK);
  store64(work, table, FIXED[64 * (kind & 3) + (symbol & 63)] + u64(table << 16));
  work[table + 8] = Number(symbol >= 30 && symbol < 40);
}

function seldom(): void {
  "use cold";
}

function below(bits: u64, count: int): u64 {
  "use inline";
  return bits & wrapU64((1n << u64(count & 63)) - 1n);
}

function next(work: Uint8Array, state: usize, row: u64, bits: u64): State {
  "use inline";
  check(work.length >= WORK && state < WORK - 16);
  return load16(work, state + 2) + 8 * int(bits & ((1n << (row >> 60n)) - 1n));
}

/** A copy of the row that takes no bits for the next state */
function asLast(work: Uint8Array, state: State, i: Int<0, 2>): State {
  "use inline";
  check(work.length >= WORK);
  const row = load64(work, state);
  store64(work, LAST_ROWS + 8 * i, wrapU64(row + (row >> 60n)) & 0xfffffffffffffffn);
  return LAST_ROWS + 8 * i;
}

/** So that halves that are picked from two vectors are in order */
function slot(i: int): Int<0, 56> {
  "use inline";
  return ((i & 2) << 4) | ((i & 4) << 2) | ((i & 1) << 3);
}

function sumUp(d: Cpu<256, "avx2">, work: Uint8Array, record: Record, few: U32<256>, short: U32<256>): void {
  "use inline";
  check(work.length >= WORK);
  const none = splat32(d, 0);
  let ends = or(shl(add(few, short), 16), few);
  ends = add(ends, as32(shl(as64(ends), 32)));
  ends = add(ends, as32(slide(as8(none), as8(pick32(ends, 1, 1, 1, 1)), 8)));
  ends = add(ends, blocksBefore(none, pick32(ends, 3, 3, 3, 3)));
  store(work, ENDS + record, ends);
  store(work, STARTS + record, sub(shr(ends, 16), short));
}

/** For a group that starts at `position`. It says where the next one starts. */
function aim(d: Cpu<256, "avx2">, work: Uint8Array, record: Record, offsets: U32<256>, position: U32<256>, isWide: boolean): U32<256> {
  "use inline";
  check(work.length >= WORK);
  const stored = (at: Int<0, 16384>): U32<256> => as32(load(d, work, at + record));
  const match = stored(MATCH_LENGTHS), once = splat32(d, 32);
  const isLong = isWide ? or(gtSigned(match, splat32(d, 64)), gtSigned(min32(match, once), offsets)) : gtSigned(match, min32(offsets, once));
  const isSpecial = or(gtSigned(stored(LITERAL_LENGTHS), once), isLong);
  store(work, SOURCES + record, or(sub(add(position, stored(STARTS)), offsets), isSpecial));
  return add(position, shr(loadSplat32(d, work, ENDS + record + 28), 16));
}

function repeatOften(d: Cpu<256, "avx2">, out: Uint8Array, from: usize, at: usize, end: usize): void {
  "use cold";
  copyMatch(d, out, from, at, end);
}

export class Sequences {
  /** The offsets that can be repeated */
  readonly repeats: Inline<Uint32Array, 8> = new Uint32Array(8);
  /** How far it has come in the output and in the literals */
  at: usize = 0;
  literal: int = 0;
  /** Where the last one ends that has been looked at closely */
  wanted: int = 0;
  private literalLength: State = 0;
  private offset: State = 0;
  private matchLength: State = 0;
  /** How many bits have not been read */
  private unread: int = 0;
  /** The turn, and how much of it has been done */
  private group: int = 0;
  private record: Record = 0;
  private found: Int<0, 8> = 0;
  private copied: Int<0, 8> = 0;
  /** An even and an odd turn whose numbers do not fit in vectors */
  private readonly awkward: Inline<Int32Array, 2> = new Int32Array(2);

  private take(work: Uint8Array, count: int): u64 {
    this.unread -= count;
    return below(bitsAt(work, this.unread), count);
  }

  private findOne(work: Uint8Array, i: Int<0, 7>, isLast: boolean): void {
    requires(work.length >= WORK);
    const ring = this.record;
    const { literalLength, offset, matchLength } = this;
    const x = load64(work, offset),
      y = load64(work, matchLength),
      z = load64(work, literalLength);
    const number = int((wrapU64(x + y + z) >> 32n) & 0xffffffn);
    if ((wrapU64(x + y + z) & IS_MODERATE) === 0n) this.awkward[this.group & 1] = (this.group + 2) | 0;
    const ofOffset = this.take(work, (number >> 10) & 31);
    const ofLengths = (number & 31) + ((number >> 5) & 31);
    store64(work, BITS + ring + slot(i), wrapU64(ofOffset << u64(ofLengths)) | this.take(work, ofLengths));
    store64(work, SUMS + ring + slot(i), u64(number) << 32n);
    if (isLast) return;
    const bits = this.take(work, int((x >> 60n) + (y >> 60n) + (z >> 60n)));
    this.offset = next(work, offset, x, bits);
    this.matchLength = next(work, matchLength, y, bits >> (x >> 60n));
    this.literalLength = next(work, literalLength, z, bits >> ((x >> 60n) + (y >> 60n)));
  }

  /** Those from `from` on that are moderate. It says how far it has come. */
  private findSome(d: Cpu<256, "avx2">, work: Uint8Array, from: Int<0, 8>, to: int): Int<0, 8> {
    requires(work.length >= WORK);
    const ring = this.record;
    let { literalLength, offset, matchLength } = this;
    let lowest = (this.unread - LOADED) >> 3;
    let spare = u64(this.unread & 7);
    let i: Int<0, 8> = from;
    for (; i < to && i < GROUP && isInside(lowest - BLOCK + 8, 131072 + 8); i++) {
      const x = load64(work, offset),
        y = load64(work, matchLength),
        z = load64(work, literalLength);
      const sum = wrapU64(spare + x + y + z);
      if ((sum & IS_MODERATE) === 0n) break;
      const bits = load64(work, lowest) >> (sum & 63n);
      const withoutOffset = bits >> (x >> 60n), withoutMatch = withoutOffset >> (y >> 60n);
      offset = next(work, offset, x, bits);
      matchLength = next(work, matchLength, y, withoutOffset);
      literalLength = next(work, literalLength, z, withoutMatch);
      store64(work, SUMS + ring + slot(i), sum);
      store64(work, BITS + ring + slot(i), withoutMatch >> (z >> 60n));
      lowest += (int(sum & 255n) >> 3) - STEP;
      spare = sum & 7n;
    }
    this.literalLength = literalLength;
    this.offset = offset;
    this.matchLength = matchLength;
    this.unread = 8 * lowest + LOADED + int(spare);
    return i;
  }

  /** The last group but one */
  private workOutSlowly<W extends Width>(d: Cpu<W>, work: Uint8Array, count: int): void {
    requires(work.length >= WORK);
    const to = this.record;
    const repeats = this.repeats;
    for (let i = 0; i < count && i < GROUP; i++) {
      const number = load32(work, ASIDE + slot(i) + 4);
      const bits = load64(work, ASIDE + 64 + slot(i));
      const ofLiterals = number & 31,
        ofMatch = (number >> 5) & 31,
        ofOffset = (number >> 10) & 31;
      const literals = (((number >> 15) & 15) << ofLiterals) + int(below(bits, ofLiterals) & 0xffffn);
      const match = (((number >> 19) & 31) << ofMatch) + int(below(bits >> u64(ofLiterals), ofMatch) & 0xffffn) + 3;
      const value = int(((1n << u64(ofOffset)) | below(bits >> u64(ofLiterals + ofMatch), ofOffset)) & 0xffffffffn);
      const which = value > 3 ? 0 : literals === 0 ? value + 1 : value;
      const offset = which === 0 ? value - 3 : which === 4 ? Math.max(repeats[4] - 1, 0) : repeats[3 + which];
      if (which !== 1 && which !== 2) repeats[6] = repeats[5];
      if (which !== 1) repeats[5] = repeats[4];
      repeats[4] = offset;
      store32(work, LITERAL_LENGTHS + to + 4 * i, literals);
      store32(work, MATCH_LENGTHS + to + 4 * i, match);
      store32(work, OFFSETS + to + 4 * i, offset);
    }
  }

  /** Whether it is valid. There are literals up to `literals`, and the output may go up to `end`. */
  private copy<W extends Width>(
    d: Cpu<W>,
    work: Uint8Array,
    out: Uint8Array,
    count: u32,
    match: u32,
    offset: u32,
    literals: int,
    end: int,
  ): boolean {
    "use noinline";
    requires(work.length >= WORK);
    const { at, literal } = this;
    const start = at + count;
    const stop = start + match;
    const from = start - offset;
    this.wanted = stop;
    if (literal + count > literals || stop > end || !isInside(from, start) || stop > out.length) return false;
    this.at = stop;
    this.literal = literal + count;
    if (stop + OVERRUN > out.length || count > 256) out.set(work.subarray(literal, literal + count), at);
    else for (let k = 0; k < count; k += d.bytes) store(out, at + k, load(d, work, literal + k));
    if (stop + OVERRUN > out.length) copyExactly(out, from, start, stop);
    else copyMatch(d, out, from, start, stop);
    return true;
  }

  private copyOne<W extends Width>(d: Cpu<W>, work: Uint8Array, out: Uint8Array, i: Int<0, 7>, literals: int, end: int): boolean {
    requires(work.length >= WORK);
    const stored = (at: Int<0, 16384>): u32 => load32(work, at + RECORD - this.record + 4 * i);
    return this.copy(d, work, out, stored(LITERAL_LENGTHS), stored(MATCH_LENGTHS), stored(OFFSETS), literals, end);
  }

  /** The same for those that are short */
  private copySome(
    d: Cpu<256, "avx2">, work: Uint8Array, out: Uint8Array, from: Int<0, 8>, to: int, literals: Int<0, 200000>, end: int,
  ): Int<0, 8> {
    requires(work.length >= WORK);
    const record = RECORD - this.record,
      room = Math.min(end + 1, out.length - OVERRUN);
    let at: usize = this.at;
    let literal: Int<0, 200000> = Math.min(Math.max(this.literal, 0), literals);
    let i: Int<0, 8> = from;
    for (; i < to && i < GROUP; i++) {
      const some = load32(work, LITERAL_LENGTHS + record + 4 * i);
      const start = at + some,
        after = literal + some;
      const stop = start + load32(work, MATCH_LENGTHS + record + 4 * i),
        source = start - load32(work, OFFSETS + record + 4 * i);
      if (some > 32 || after > literals || stop >= room || !isInside(source, start)) break;
      store(out, start - some, load(d, work, literal));
      copyMatch(d, out, source, start, stop);
      at = stop;
      literal = after;
    }
    this.at = at;
    this.literal = literal;
    return i;
  }

  /** One after the other, while they take no more bits than are loaded. It says how many are left, or -1. */
  private plainly<W extends Width>(d: Cpu<W>, work: Uint8Array, out: Uint8Array, count: int, literals: Int<0, 200000>, end: int): int {
    "use noinline";
    requires(work.length >= WORK);
    let { literalLength, offset, matchLength } = this;
    let at: usize = this.at;
    let literal: Int<0, 200000> = Math.min(Math.max(this.literal, 0), literals);
    let lowest = (this.unread - LOADED) >> 3;
    let spare = u64(this.unread & 7);
    let first = this.repeats[4];
    const room = Math.min(end + 1, out.length - OVERRUN);
    // What is better off in memory: the second offset, the third, and how many turns are left
    store32(work, OLDER, this.repeats[5]);
    store32(work, OLDER + 4, this.repeats[6]);
    store32(work, TURNS, Math.max(count - 1, 0) >>> 0);
    willWrite(out);
    for (;;) {
      const turns = (load32(work, TURNS) - 1) | 0;
      store32(work, TURNS, turns >>> 0);
      if (turns < 0) {
        seldom();
        if (turns < -1) break;
        offset = asLast(work, offset, 0);
        matchLength = asLast(work, matchLength, 1);
        literalLength = asLast(work, literalLength, 2);
      }
      if (!isInside(lowest, WORK - 7)) {
        seldom();
        break;
      }
      const x = load64(work, offset),
        y = load64(work, matchLength),
        z = load64(work, literalLength);
      const sum = wrapU64(spare + x + y + z);
      if ((sum & IS_LOADED) === 0n) {
        seldom();
        break;
      }
      const bits = load64(work, lowest) >> (sum & 63n);
      const withoutOffset = bits >> (x >> 60n), withoutMatch = withoutOffset >> (y >> 60n);
      offset = next(work, offset, x, bits);
      matchLength = next(work, matchLength, y, withoutOffset);
      literalLength = next(work, literalLength, z, withoutMatch);
      lowest += (int(sum & 255n) >> 3) - STEP;
      spare = sum & 7n;
      const ofLiterals = (sum >> 32n) & 31n,
        ofMatch = (sum >> 37n) & 31n,
        ofOffset = (sum >> 42n) & 31n;
      const extra = withoutMatch >> (z >> 60n);
      const rest = extra >> ofLiterals;
      const some = int((wrapU64(((sum >> 47n) & 15n) << ofLiterals) | (extra & ((1n << ofLiterals) - 1n))) & 0xffffffffn);
      const match = int((wrapU64(((sum >> 51n) & 31n) << ofMatch) | (rest & ((1n << ofMatch) - 1n))) & 0xffffffffn) + 3;
      const value = int((((rest >> ofMatch) & ((1n << ofOffset) - 1n)) | (1n << ofOffset)) & 0xffffffffn);
      const which = value > 3 ? 5 : some === 0 ? value + 1 : value;
      if (which > 1) {
        const second = load32(work, OLDER),
          third = load32(work, OLDER + 4);
        if (which > 2) store32(work, OLDER + 4, second);
        store32(work, OLDER, first);
        first = value > 3 ? value - 3 : which === 2 ? second : which === 3 ? third : Math.max(first - 1, 0);
      }
      const start = at + some;
      const stop = start + match;
      const from = start - first;
      const after = literal + some;
      if (some <= d.bytes && after <= literals && stop < room && isInside(from, start)) {
        store(out, start - some, load(d, work, literal));
        if (match <= d.bytes && match <= first) store(out, start, load(d, out, from));
        else copyMatch(d, out, from, start, stop);
      } else {
        seldom();
        this.at = at;
        this.literal = literal;
        if (!this.copy(d, work, out, some, match, first, literals, end) || after > literals || stop > out.length) return -1;
      }
      at = stop;
      literal = after;
    }
    this.literalLength = literalLength;
    this.offset = offset;
    this.matchLength = matchLength;
    this.unread = 8 * lowest + LOADED + int(spare);
    this.at = at;
    this.literal = literal;
    this.repeats[4] = first;
    this.repeats[5] = load32(work, OLDER);
    this.repeats[6] = load32(work, OLDER + 4);
    return (load32(work, TURNS) | 0) + 2;
  }

  private one<W extends Width>(d: Cpu<W>, work: Uint8Array, out: Uint8Array, isLast: boolean, literals: int, end: int): boolean {
    requires(work.length >= WORK);
    this.record = 0;
    this.findOne(work, 0, isLast);
    work.copyWithin(ASIDE, SUMS, LITERAL_LENGTHS);
    this.workOutSlowly(d, work, 1);
    this.record = RECORD;
    return this.copyOne(d, work, out, 0, literals, end);
  }

  private oneByOne<W extends Width>(d: Cpu<W>, work: Uint8Array, out: Uint8Array, count: int, literals: Int<0, 200000>, end: int): boolean {
    requires(work.length >= WORK);
    for (let left = count; left > 0; left--) {
      left = this.plainly(d, work, out, left, literals, end);
      if (left <= 0) return left === 0;
      if (!this.one(d, work, out, left === 1, literals, end)) return false;
    }
    return true;
  }

  /**
   * Whole turns while nothing is out of the ordinary, and then part of one. Each step waits for the one before it, which leaves time for
   * the rest.
   */
  private quickly<B extends Exact<boolean>, R extends Exact<int>>(
    d: Cpu<256, "avx2">,
    isWide: B,
    usual: R,
    work: Uint8Array,
    out: Uint8Array,
    last: int,
    literals: Int<0, 200000>,
  ): void {
    "use noinline";
    requires(work.length >= WORK);
    const all = (x: u32): U32<256> => splat32(d, x);
    const order = (index: u8): U32<256> => shrEach32(d, loadSplat32(d, ORDERS, 4 * index), load(d, NIBBLES, 0));
    // Two bits of each of four to the tops of bytes, and then the third
    const spread = repeat(d, u16x8(0x4080, 0x4080, 0x4080, 0x4080, 0x2000, 0x2000, 0x2000, 0x2000));
    const stored = (at: Int<0, 16384>): U32<256> => as32(load(d, work, at));
    const room = out.length - 63;
    const reach: u16 = usual === 16 ? 0xffff : usual === 12 ? 0xfff : 0xfff >> Math.max(Math.clz32(Math.max(out.length - this.at - 128, 1)) - 19, 0);
    const far = out.length - reach - 64;
    willWrite(work);
    let { literalLength, offset, matchLength, group, literal } = this;
    let base: u32 = this.at;
    let lowest = (this.unread - LOADED) >> 3;
    let spare = u64(this.unread & 7);
    let repeats = load(d, this.repeats, 0);
    if (this.record !== 0) {
      work.copyWithin(ASIDE, SUMS, SUMS + RECORD);
      work.copyWithin(SUMS, SUMS + RECORD, ASIDE + RECORD);
    }
    // What is too long is made to look so.
    sumUp(d, work, RECORD, min32(stored(LITERAL_LENGTHS + RECORD), all(LONG)), min32(stored(MATCH_LENGTHS + RECORD), all(LONG)));
    let position = aim(d, work, RECORD, stored(OFFSETS + RECORD), all(base), isWide);
    let waiting: [U32<256>, U32<256>] = [repeats, repeats];
    turns: for (;;) {
      for (const mine of [0, RECORD] as const) {
        const other = RECORD - mine;
        const number = odds32(stored(SUMS + mine), stored(SUMS + mine + 32));
        const extra = evens32(stored(BITS + mine), stored(BITS + mine + 32));
        this.record = mine;
        this.found = this.copied = 0;
        waiting = [number, extra];
        if (group >= last || !isInside(lowest - BLOCK + 8, 131072 + 8) || !isInside(literal, literals + 1) || !isInside(base, far) || load16(work, ENDS + other + 30) > reach) {
          seldom();
          break turns;
        }
        const ahead = partOf(out, base, reach + 65);
        const some = partOf(work, literal, SLACK);
        for (const line of [0, 64, 128, 192, 256]) if (isWide || line < 192) prefetch(d, ahead, AHEAD + line);
        let value = number,
          which = number,
          after = number;
        let up = lowest;
        for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) {
          const x = load64(work, offset),
            y = load64(work, matchLength),
            z = load64(work, literalLength);
          const sum = wrapU64(opaque(wrapU64(spare + x + y)) + z);
          if ((sum & IS_MODERATE) === 0n) {
            seldom();
            this.found = this.copied = i;
            lowest = up - STEP * i;
            break turns;
          }
          const bits = load64(work, up - STEP * i) >> (sum & 63n);
          const withoutOffset = bits >> (x >> 60n), withoutMatch = withoutOffset >> (y >> 60n);
          store64(work, SUMS + mine + slot(i), sum);
          offset = next(work, offset, x, bits);
          literalLength = next(work, literalLength, z, withoutMatch);
          matchLength = next(work, matchLength, y, withoutOffset);
          store64(work, BITS + mine + slot(i), withoutMatch >> (z >> 60n));
          up += int(sum & 255n) >> 3;
          spare = sum & 7n;
          store(
            ahead,
            i === 0 ? 0 : load16(work, ENDS + other + 4 * i - 2) & reach,
            load(d, some, i === 0 ? 0 : load16(work, ENDS + other + 4 * i - 4)),
          );
          const from = load32(work, SOURCES + other + 4 * i);
          if (isInside(from, room)) {
            const start = load16(work, STARTS + other + 4 * i) & reach;
            store(ahead, start, load(d, out, from));
            if (isWide) store(ahead, start + 32, load(d, out, from + 32));
          } else {
            seldom();
            const entry = other + 4 * i, start = base + load16(work, STARTS + entry), stop = base + load16(work, ENDS + entry + 2);
            const source = start - load32(work, OFFSETS + entry);
            const longest = (load32(work, LITERAL_LENGTHS + entry) | load32(work, MATCH_LENGTHS + entry)) >>> 0;
            if (longest >= LONG || !isInside(source, start) || stop + OVERRUN > out.length) {
              this.found = i + 1;
              this.copied = i;
              lowest = up - STEP * (i + 1);
              break turns;
            }
            let more = literal + load16(work, ENDS + entry - 4) + 32;
            for (let to = base + load16(work, ENDS + entry - 2) + 32; to < start && to < stop && more < WORK - 32; to += 32, more += 32)
              store(out, to, load(d, work, more));
            if (source + 32 > start) repeatOften(d, out, source, start, stop);
            else for (let to = start, at = source; to < stop && at < stop; to += 32, at += 32) store(out, to, load(d, out, at));
          }
          if (i === 0) {
            const width = and(number, all(31));
            value = shrEach32(d, extra, width);
            store(work, LITERAL_LENGTHS + mine, sub(extra, shlEach32(d, sub(value, and(shr(number, 15), all(15))), width)));
          } else if (i === 1) {
            const width = and(shr(number, 5), all(31)), rest = shrEach32(d, value, width);
            store(work, MATCH_LENGTHS + mine, add(sub(value, shlEach32(d, sub(rest, and(shr(number, 19), all(31))), width)), all(3)));
            value = rest;
          } else if (i === 2) {
            const above = shlEach32(d, all(0xffffffff), and(shr(number, 10), all(31)));
            value = sub(andNot(value, above), above);
          } else if (i === 3) {
            which = andNot(sub(value, eq(stored(LITERAL_LENGTHS + mine), all(0))), gtSigned(value, all(3)));
            value = sub(value, all(3));
          } else if (i === 4) {
            sumUp(d, work, mine, stored(LITERAL_LENGTHS + mine), stored(MATCH_LENGTHS + mine));
          } else if (i === 5) {
            const marks = topBits(as8(mul(pack32(which, which), spread)));
            if ((marks & 0xff00ff00n) !== 0n) {
              seldom();
              this.found = this.copied = i + 1;
              lowest = up - STEP * (i + 1);
              break turns;
            }
            const first = permute32(d, blend32(d, value, repeats, 0xf0), order(int(marks & 255n)));
            after = permute32(d, oddBlocks(value, first), order(int((marks >> 16n) & 255n)));
            value = join(d, low(first), low(after));
            store(work, OFFSETS + mine, value);
          } else if (i === 6) position = aim(d, work, mine, value, position, isWide);
        }
        lowest = up - STEP * GROUP;
        base = (base + load16(work, ENDS + other + 30)) >>> 0;
        literal += load16(work, ENDS + other + 28);
        repeats = after;
        group++;
      }
    }
    if (this.found === 0) work.copyWithin(ASIDE, SUMS + this.record, LITERAL_LENGTHS + this.record);
    else {
      store(work, ASIDE, zipLow(all(0), waiting[0]));
      store(work, ASIDE + 32, zipHigh(all(0), waiting[0]));
      store(work, ASIDE + 64, zipLow(waiting[1], all(0)));
      store(work, ASIDE + 96, zipHigh(waiting[1], all(0)));
    }
    store(this.repeats, 0, repeats);
    this.literalLength = literalLength;
    this.offset = offset;
    this.matchLength = matchLength;
    this.unread = 8 * lowest + LOADED + int(spare);
    this.group = group;
    const before = ENDS + RECORD - this.record + 4 * this.copied - 4;
    this.at = base + load16(work, before + 2);
    this.literal = literal + load16(work, before);
  }

  /**
   * In each turn, it finds a group, works out the last but one, which has been stored long enough to be loaded without waiting, and copies
   * the one before that.
   */
  private inGroups<B extends Exact<boolean>>(d: Cpu<256, "avx2">, isWide: B, work: Uint8Array, out: Uint8Array, count: int, literals: Int<0, 200000>, end: int): boolean {
    requires(work.length >= WORK);
    const groups = (count + GROUP - 1) >> 3, { awkward } = this;
    awkward.fill(0);
    for (this.group = this.record = 0; this.group < groups + 3; this.group++, this.record = RECORD - this.record) {
      this.found = this.copied = 0;
      const turn = this.group, last = awkward[~turn & 1] === turn + 1 ? turn + 1 : groups - 1;
      if (turn < 3 || turn >= groups - 1 || awkward[turn & 1] === turn) work.copyWithin(ASIDE, SUMS + this.record, LITERAL_LENGTHS + this.record);
      else {
        // What has stopped between two turns may go on with less room.
        for (let before = -1; this.found === 0 && this.group > before && this.group < last; ) {
          before = this.group;
          if (out.length - this.at > SLACK + AHEAD) this.quickly(d, isWide, 16, work, out, last, literals);
          else if (out.length - this.at > 4096 + AHEAD) this.quickly(d, isWide, 12, work, out, last, literals);
          else this.quickly(d, isWide, 0, work, out, last, literals);
        }
      }
      if (this.literal > literals) return false;
      const group = this.group;
      const left = count - GROUP * group;
      for (let i = this.found; i < GROUP && i < left; i++) {
        i = this.findSome(d, work, i, left - 1);
        if (i < GROUP) this.findOne(work, i, i + 1 === left);
      }
      for (let i = this.copied; group >= 3 && i < GROUP && i < left + 3 * GROUP; i++) {
        i = this.copySome(d, work, out, i, left + 3 * GROUP, literals, end);
        if (i < GROUP && i < left + 3 * GROUP && !this.copyOne(d, work, out, i, literals, end)) return false;
      }
      if (group >= 2) this.workOutSlowly(d, work, left + 2 * GROUP);
    }
    return true;
  }

  /** `count` of them are between `start` and `stop` in the work area. `tables` and `logs` are by kind. Whether they are valid. */
  run(
    start: int,
    stop: int,
    count: int,
    tables: Uint16Array,
    logs: Uint8Array,
    work: Uint8Array,
    literals: Int<0, 131072>,
    out: Uint8Array,
    end: int,
  ): boolean {
    requires(work.length >= WORK);
    const { at, repeats } = this;
    const [latest, second, third] = [repeats[4], repeats[5], repeats[6]];
    const all = bitsBelowMark(work, start, stop);
    const first = (kind: Kind): State => tables[kind] + 8 * int(this.take(work, logs[kind]) & 511n);
    const begin = (): void => {
      this.unread = all;
      this.literalLength = first(Kind.LiteralLength);
      this.offset = first(Kind.Offset);
      this.matchLength = first(Kind.MatchLength);
      this.literal = LITERALS;
    };
    this.wanted = 0;
    if (all < 0) return false;
    begin();
    const wide = simd256();
    const isValid =
      wide === null
        ? this.oneByOne(simd128(), work, out, count, LITERALS + literals, end)
        : count < FEW || out.length > 0x7fffffff
          ? this.oneByOne(wide, work, out, count, LITERALS + literals, end)
          : work[tables[Kind.MatchLength] + (8 << (logs[Kind.MatchLength] & 15))] !== 0
            ? this.inGroups(wide, true, work, out, count, LITERALS + literals, end)
            : this.inGroups(wide, false, work, out, count, LITERALS + literals, end);
    if (isValid && this.unread >= 8 * start) return this.unread === 8 * start;
    // What is wrong does not depend on what is in front of the stream.
    work.fill(0, start - 16, start);
    begin();
    this.at = at;
    [repeats[4], repeats[5], repeats[6]] = [latest, second, third];
    for (let left = count; left > 0 && this.unread >= 8 * start; left--)
      if (!this.one(simd128(), work, out, left === 1, LITERALS + literals, end)) return false;
    this.wanted = 0;
    return false;
  }
}
