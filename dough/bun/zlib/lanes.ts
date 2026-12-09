"use dough";
"use on demand";
// Decodes a block at several places at once. A lane that starts at any bit soon gets in step with the symbols, which shows when the lane before it arrives.
import {
  add,
  and,
  andNot,
  as16,
  as32,
  as64,
  as8,
  blocksBefore,
  choose,
  ctz64,
  eq,
  gtSigned,
  int,
  lane,
  load,
  load16,
  load32,
  load64,
  min16,
  mulHigh16,
  opaque,
  or,
} from "dough";
import {
  permute32,
  prefetch,
  repeat,
  requires,
  shl,
  shr,
  shrEach32,
  shuffle,
  simd512,
  slide,
  splat16,
  splat32,
  splat8,
  store,
  store16,
  store32,
  store64,
  sub,
} from "dough";
import { at256, compress, early512, high, low, popcount64, topBits, u64x2, u16x8, u64, u8x16, wrapU64, xor } from "dough";
import type { Cpu } from "dough";
import { copyMatch, OVERRUN } from "../lz/copy.ts";
import { WINDOW } from "./codes.ts";
import { ENTRIES, Entry, Tables } from "./tables.ts";
import type { Bits } from "./tables.ts";

const LANES = 5;
/** Of two entries each */
const MOST_ROWS = 400;
const PLANNED_ROWS = 370;
/** With those for a lane to go on by itself until it is in step with the next */
const MOST_TOKENS = 896;
const LEAST_BITS = 640;
/** What is written at once, so that a position takes 16 bits */
const MOST_BYTES = 22000;
/** So far ahead of the output, literals are put where they can be copied like matches. */
const STAGE = MOST_BYTES + 8300;
/** How much room lanes need */
export const SPAN = 32768 + OVERRUN;

/** After the tables: the input with its bits in reverse order, which lanes go through from the end */
const INPUT = ENTRIES + 64;
export const REACH = 8192;
/** Where the first 8 bytes are */
export const TURNED = INPUT + REACH - 1;
/** For each lane, a column for the first entries of the rows and one for the second. They too go down, from an empty row. */
const FOUND = INPUT + REACH + 64;
const COLUMN = 4 * (MOST_TOKENS / 2 + 24);
const TOP = COLUMN - 8;
/** From an entry to the bits that it was found with */
const APART = 2 * LANES * COLUMN;
/** For each entry, from where and to where it copies, counted from the start of the history */
const SOURCES = (FOUND + 2 * APART + 127) & -64;
const TARGETS = SOURCES + 2 * 1088;
export const WORK = TARGETS + 2 * 1088;

const ends: PerThread<Inline<Uint16Array, 5>> = new Uint16Array(5);
const NUMBERS: Inline<Uint16Array, 32> = new Uint16Array(32);
const BACKWARDS: Inline<Uint32Array, 16> = new Uint32Array(16);
for (let i = 0; i < 32; i++) NUMBERS[i] = i;
for (let i = 0; i < 16; i++) BACKWARDS[i] = 15 - i;

type Five<T> = [T, T, T, T, T];
type Token = Int<0, 896>;
type Which = Int<0, 4>;

function slot(which: Which, token: Int<-1, 897>): Int<0, 120000> {
  "use inline";
  return FOUND + (2 * which + (token & 1)) * COLUMN + TOP - 4 * (token >> 1);
}

function bitsReversed<W extends Width>(d: Cpu<W>, bytes: U8<W>): U8<W> {
  "use inline";
  const nibbles = repeat(d, u8x16(0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15));
  return or(shuffle(as8(shl(as16(nibbles), 4)), and(bytes, splat8(d, 15))), shuffle(nibbles, and(as8(shr(as16(bytes), 4)), splat8(d, 15))));
}

export function turn<W extends Width>(d: Cpu<W>, input: Uint8Array, work: Uint8Array): void {
  requires(work.length >= WORK);
  const backwards = repeat(d, u8x16(15, 14, 13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0));
  let i = 0;
  const some = (at: Int<0, 8192>): void => {
    "use inline";
    const turned = shuffle(bitsReversed(d, load(d, input, at)), backwards);
    store(work, INPUT + REACH + 7 - d.bytes - at, d.bytes === 16 ? turned : blocksBefore(turned, turned));
  };
  for (; i + d.bytes <= input.length && i < REACH; i += d.bytes) some(i);
  if (i > 0 && i < REACH && input.length >= d.bytes && input.length <= REACH) return some(input.length - d.bytes);
  for (; i < input.length && i < REACH; i++) work[INPUT + REACH + 6 - i] = lane(bitsReversed(d, splat8(d, input[i])), 0);
}

/** A position counts down from 65535. The next bit is the highest. */
function wordAt(work: Uint8Array, left: u64): u64 {
  "use inline";
  requires(work.length >= WORK);
  return wrapU64(load64(work, INPUT + (int(left & 0xffffn) >> 3)) << ((left ^ 0xffffffffffffffffn) & opaque(7n) & 63n));
}

function decodeRows(d: Cpu<256>, work: Uint8Array, bits: Bits, rows: Int<0, 400>): void {
  "use total";
  "use noinline";
  requires(work.length >= WORK);
  const unused = 52n | u64((12 - bits) & 3);
  let lefts: Five<u16> = [ends[0], ends[1], ends[2], ends[3], ends[4]];
  let [a, b, c, e, f] = lefts.map(left => u64(left));
  for (let row = TOP; row > TOP - 4 * rows; row -= 4) {
    const one = (i: Which, word: u64): u32 => {
      "use inline";
      const at = FOUND + 2 * i * COLUMN + row;
      const entry = load32(work, (load32(work, at + COLUMN + 4) & Entry.Link) + 4 * int((word >> unused) & 4095n));
      store32(work, at, entry);
      store64(work, at + APART - 4, word);
      return entry;
    };
    const two = (i: Which, left: u64, word: u64, first: u32): u64 => {
      "use inline";
      const at = FOUND + (2 * i + 1) * COLUMN + row;
      const rest = wrapU64(word << u64(first & 63));
      const second = load32(work, (first & Entry.Link) + 4 * int((rest >> unused) & 4095n));
      store32(work, at, second);
      store64(work, at + APART - 4, rest);
      return wrapU64(opaque(left) - u64((first + second) & 63));
    };
    // In this order the lanes fit into the registers.
    const wa = wordAt(work, a);
    const wb = wordAt(work, b);
    const xa = one(0, wa);
    const wc = wordAt(work, c);
    const xb = one(1, wb);
    a = two(0, a, wa, xa);
    const we = wordAt(work, e);
    const xc = one(2, wc);
    b = two(1, b, wb, xb);
    const wf = wordAt(work, f);
    const xe = one(3, we);
    c = two(2, c, wc, xc);
    const xf = one(4, wf);
    e = two(3, e, we, xe);
    f = two(4, f, wf, xf);
  }
  lefts = [int(a & 0xffffn), int(b & 0xffffn), int(c & 0xffffn), int(e & 0xffffn), int(f & 0xffffn)];
  for (const i of [0, 1, 2, 3, 4] as const) ends[i] = lefts[i];
}

/** From `token` on, a lane does nothing. */
function cut(d: Cpu<256>, work: Uint8Array, which: Which, token: Token): void {
  for (const at of [slot(which, token), slot(which, token + 1)] as const) {
    store(work, at - 28, splat8(d, 0));
    store(work, at - 60, splat8(d, 0));
  }
}

/** What the entries from `first`, which starts a row, to `end` stand for */
function bitsOf(d: Cpu<256>, work: Uint8Array, which: Which, first: Token, end: int): int {
  let sums = splat32(d, 0);
  let token = first;
  for (let at = slot(which, first) - 28; token + 16 <= end; token += 16, at -= 32)
    sums = add(sums, and(add(as32(load(d, work, at)), as32(load(d, work, at + COLUMN))), splat32(d, 63)));
  let sum = 0;
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7] as const) sum += lane(sums, i);
  for (; token < end; token++) sum += load32(work, slot(which, token)) & 63;
  return sum;
}

/** Where there is an `Entry.Stop` in the group that `evaluate` has stopped at, or -1 */
let stop: PerThread<Int<-1, 1000>> = -1;
let failed: PerThread<Int<0, 1060>> = 0;

/** `marks` has two bits for each of the `count` entries: whether one copy does not do. False if the distance of `failed` is too far. */
function copyGroup(d: Cpu<256>, work: Uint8Array, all: Uint8Array, first: Int<0, 1023>, count: 16 | 32, marks: u64): boolean {
  "use inline";
  requires(work.length >= WORK && all.length >= 65536 + OVERRUN);
  for (let four = first, left = marks; four < first + count; four += 4, left >>= 8n) {
    let to = load64(work, TARGETS + 2 * four);
    prefetch(d, all, int(to & 0xffffn) + 384);
    for (const k of [0, 1, 2, 3] as const) {
      const from = load16(work, SOURCES + 2 * (four + k)), start = int(to & 0xffffn);
      to = opaque(to >> 16n);
      if ((left & wrapU64(1n << u64(2 * k))) === 0n) {
        store(all, start, load(d, all, from));
        continue;
      }
      const stop = load16(work, TARGETS + 2 * (four + k) + 2);
      if (from >= start) return (failed = four + k), false;
      if (start - from < 32 || stop - start > 128 || start > 65536 - 128) copyMatch(d, all, from, start, stop);
      else for (const at of [0, 32, 64, 96] as const) store(all, start + at, load(d, all, from + at));
    }
  }
  return true;
}

/** From `first` on, which starts a row, lower halves of entries go to `TARGETS` and their numbers to `SOURCES`. How many: it ends before a `stop`. */
function evaluate<W extends Width>(d: Cpu<W, "avx2">, work: Uint8Array, which: Which, first: Token, end: Token, ahead: Uint8Array): Token {
  "use total";
  "use noinline";
  requires(work.length >= WORK && ahead.length >= SPAN);
  const upper = splat32(d, 0xffff0000);
  const lows = (even: U32<W>, odd: U32<W>): U16<W> => as16(choose(upper, shl(odd, 16), even));
  const highs = (even: U32<W>, odd: U32<W>): U16<W> => as16(choose(upper, odd, shr(even, 16)));
  const swapped = repeat(d, u8x16(1, 0, 3, 2, 5, 4, 7, 6, 9, 8, 11, 10, 13, 12, 15, 14));
  const backwards = load(d, BACKWARDS, 16 - (d.bytes >> 2));
  const forwards = (rows: U16<W>): U16<W> => as16(permute32(d, as32(rows), backwards));
  stop = -1;
  let token = first;
  for (; token < end; token += d.bytes >> 1) {
    const at = FOUND + 2 * which * COLUMN + TOP + 4 - d.bytes - 4 * (token >> 1);
    const even = as32(load(d, work, at));
    const odd = as32(load(d, work, at + COLUMN));
    const low = forwards(lows(even, odd));
    const stops = topBits(as8(shl(low, 2))) & 0xaaaaaaaaaaaaaaaan;
    if (stops !== 0n) {
      stop = token + (ctz64(stops) >> 1);
      break;
    }
    const high = forwards(highs(even, odd));
    const range = and(high, sub(splat16(d, 0), high));
    const lined = (entries: U32<W>, bits: U8<W>): U32<W> => shrEach32(d, as32(bits), andNot(splat32(d, 31), entries));
    const last = forwards(lows(lined(even, load(d, work, at + APART)), lined(odd, load(d, work, at + COLUMN + APART))));
    const turned = as16(shuffle(bitsReversed(d, as8(last)), swapped));
    const done = (token - first) & 1023;
    store(ahead, STAGE + 2 * done, high);
    store(work, TARGETS + 2 * done, low);
    store(work, SOURCES + 2 * done, add(shr(xor(high, range), 1), mulHigh16(add(turned, turned), range)));
  }
  return Math.min(Math.max(token - first, 0), MOST_TOKENS);
}

/** Finds out from where to where each of them copies, and does it. How many it has got through: it does not exceed `most` bytes. */
function place<W extends Width>(
  d: Cpu<W, "avx2">,
  e: Cpu<256>,
  work: Uint8Array,
  count: Token,
  out: Uint8Array,
  history: u16,
  most: u16,
  goal: Uint8Array,
): Token {
  "use total";
  "use noinline";
  requires(work.length >= WORK && out.length >= 65536 + OVERRUN);
  const all = (x: u16): U16<W> => splat16(d, x);
  const fourth = as8(repeat(d, u16x8(0x8080, 0x8080, 0x8080, 0x8080, 0x0706, 0x0706, 0x0706, 0x0706)));
  let position = all(history);
  let staged = add(all((history + STAGE) & 0xffff), shl(load(d, NUMBERS, 0), 1));
  let carried = all(0);
  let reached = history;
  let done = 0;
  let late: u64 = 0n;
  const group = d.bytes === 64 ? 32 : 16;
  for (; done < count; done += group) {
    const low = as16(load(d, work, TARGETS + 2 * done)), number = as16(load(d, work, SOURCES + 2 * done));
    const more = and(number, eq(and(low, all(Entry.Link)), all(Entry.Length)));
    const own = and(shr(low, 6), all(63));
    const length = add(own, as16(slide(as8(blocksBefore(carried, more)), as8(more), 14)));
    let sum = add(length, as16(shl(as64(length), 16)));
    sum = add(sum, as16(shl(as64(sum), 32)));
    sum = add(sum, as16(shuffle(as8(sum), fourth)));
    const total = as16(shuffle(as8(sum), as8(all(0x0f0e))));
    let before = blocksBefore(all(0), total);
    if (d.bytes === 64) before = add(before, blocksBefore(all(0), add(before, blocksBefore(all(0), before))));
    const known = add(add(position, before), sub(sum, length));
    position = add(position, as16(permute32(d, as32(add(before, total)), splat32(d, (d.bytes >> 2) - 1))));
    if (lane(position, 0) > history + most) break;
    reached = lane(position, 0);
    prefetch(d, goal, reached - history);
    prefetch(d, goal, reached - history + 64);
    const isCareful = or(gtSigned(length, min16(number, all(32))), eq(min16(number, known), known));
    const copies = gtSigned(own, all(2));
    store(work, SOURCES + 2 * done, choose(copies, sub(sub(known, number), all(1)), staged));
    store(work, TARGETS + 2 * done, known);
    carried = more;
    staged = add(staged, all(d.bytes));
    // A group late, so that it does not wait for these stores
    if (done > 0 && !copyGroup(e, work, out, (done - group) & 1023, group, late)) return Math.min(failed, MOST_TOKENS);
    late = topBits(as8(and(copies, isCareful)));
  }
  store16(work, TARGETS + 2 * (done & 1023), reached);
  if (done > 0 && !copyGroup(e, work, out, (done - group) & 1023, group, late)) return Math.min(failed, MOST_TOKENS);
  return Math.min(done, MOST_TOKENS);
}

/** For each 8 bits: where those are that are set */
const CHOSEN: Inline<BigUint64Array, 256> = new BigUint64Array(256);
for (let bits = 1; bits < 256; bits++) CHOSEN[bits] = wrapU64(CHOSEN[bits & (bits - 1)] << 8n) | u64(ctz64(u64(bits)));

/** Writes those that have their bit. Where it ends. */
function putChosen(d: Cpu<256, "avx2">, bytes: U8<256>, bits: u64, out: Uint8Array, start: Int<0, 4096>): Int<0, 4128> {
  "use inline";
  requires(out.length >= SPAN);
  let at: Int<0, 4128> = start;
  for (const k of [0, 1] as const) {
    const [first, second] = [(bits >> u64(16 * k)) & 255n, (bits >> u64(16 * k + 8)) & 255n];
    const places = as8(u64x2(CHOSEN[int(first)], CHOSEN[int(second)] | 0x0808080808080808n));
    const some = as64(shuffle(k === 0 ? low(bytes) : high(bytes), places));
    store64(out, at, lane(some, 0));
    at = Math.min(at + popcount64(first), 4104 + 16 * k);
    store64(out, at, lane(some, 1));
    at = Math.min(at + popcount64(second), 4112 + 16 * k);
  }
  return at;
}

/** From `first` on, which starts a row, up to an entry for something else. Where that is, above how many bytes it has written. */
function putLiterals<W extends Width>(
  d: Cpu<W, "avx2">,
  work: Uint8Array,
  which: Which,
  first: Token,
  end: Token,
  put: (bytes: U8<W>, bits: u64, at: Int<0, 4096>) => int,
): u32 {
  "use inline";
  requires(work.length >= WORK);
  const upper = splat32(d, 0xffff0000);
  const backwards = load(d, BACKWARDS, 16 - (d.bytes >> 2));
  let written = 0;
  let token: int = first;
  for (; token < end && written <= 4096; token += d.bytes >> 1) {
    const at = FOUND + 2 * which * COLUMN + TOP + 4 - d.bytes - 4 * (token >> 1);
    const even = permute32(d, as32(load(d, work, at)), backwards), odd = permute32(d, as32(load(d, work, at + COLUMN)), backwards);
    const low = as16(choose(upper, shl(odd, 16), even));
    const two = topBits(as8(low)) & 0x5555555555555555n;
    const bits = (topBits(as8(shl(low, 1))) & 0x5555555555555555n) | wrapU64(two * 3n);
    const rest = topBits(as8(xor(or(shl(low, 3), eq(low, splat16(d, 0))), splat16(d, 0x8000)))) & 0xaaaaaaaaaaaaaaaan;
    const bytes = as8(choose(upper, odd, shr(even, 16)));
    if (rest !== 0n) {
      const before = ctz64(rest) - 1;
      written = put(bytes, bits & wrapU64((1n << u64(before & 63)) - 1n), written & 4095);
      token += before >> 1;
      break;
    }
    written = put(bytes, bits, written & 4095);
  }
  return ((Math.min(token, end) << 16) | written) >>> 0;
}

function literalsIn(d: Cpu<256, "avx2">, work: Uint8Array, which: Which, first: Token, end: Token, ahead: Uint8Array): u32 {
  "use noinline";
  requires(work.length >= WORK && ahead.length >= SPAN);
  const wide = simd512();
  if (wide === null) return putLiterals(d, work, which, first, end, (bytes, bits, at) => putChosen(d, bytes, bits, ahead, at));
  return putLiterals(wide, work, which, first, end, (bytes, bits, at) => {
    store(ahead, at, compress(wide, bytes, bits));
    return at + popcount64(bits);
  });
}

export const enum Outcome {
  BlockEnded,
  /** It may be worth another try after the next symbol. */
  Paused,
  GaveUp,
}

/** What a stream has learned about its blocks */
export class Lanes implements Value {
  /** In the input */
  bit: int = 0;
  written: usize = 0;
  /** The output goes no further. */
  full: int = 0;
  /** Where the output is going to be copied to, if that is known, and by how much further on */
  goal: Uint8Array = new Uint8Array(0);
  shift: int = 0;
  private expected: int = 1 << 30;
  private decoded: int = 0;
  /** Bits for 16 entries */
  private rate: u16 = 16;
  /** Entries by which a lane goes past the start of the next */
  private overlap: u8 = 20;
  /** Bits for 16 bytes of output */
  private density: u16 = 48;
  private failures: int = 0;
  private hasFewMatches = false;
  /** By how many entries it has paid to count on that */
  private credit: int = 0;

  startBlock(tables: Tables, isLast: boolean): void {
    this.hasFewMatches = tables.hasFewMatches;
    this.credit = 0;
    if (isLast) this.expected = 1 << 30;
    this.decoded = 0;
    this.failures = 0;
    this.rate = Math.max(tables.rate, 16);
  }

  follow(it: Lanes): void {
    this.expected = it.expected;
    this.decoded = it.decoded;
    this.rate = it.rate;
    this.overlap = it.overlap;
    this.density = it.density;
    this.failures = it.failures;
    this.hasFewMatches = it.hasFewMatches;
  }

  /** How many bits the next batch is for */
  private plan(left: int, room: int): int {
    const overdue = Math.max(this.decoded - this.expected, 0);
    const likely = Math.max(this.expected + (this.expected >> 5) - this.decoded, overdue + (this.expected >> 4) + LEAST_BITS);
    const wanted = Math.min(likely, left, (Math.min(Math.max(room, 0), (1 << 14) << 4) >> 4) * this.density);
    const most = Math.min((LANES * (2 * PLANNED_ROWS - this.overlap) * this.rate) >> 4, 56000);
    return wanted <= most ? wanted : wanted <= 2 * most ? wanted >> 1 : most;
  }

  /** Writes what the entries from `first` to `end` stand for, which are the bits up to `after`. Null if it has got there. */
  private write(
    d: Cpu<256, "avx2">,
    work: Uint8Array,
    out: Uint8Array,
    which: Which,
    first: Token,
    end: Token,
    after: int,
  ): Outcome | null {
    let last = end;
    let stoppedBy: u32 = 0;
    let mayBeLiterals = this.hasFewMatches;
    cut(d, work, which, end);
    for (let next = first; next < end;) {
      if ((next & 1) !== 0) store32(work, slot(which, next - 1), 0);
      const token = next & 1022;
      const history = Math.min(this.written, WINDOW);
      const all = out.subarray(this.written - history);
      const ahead = out.subarray(this.written);
      if (ahead.length < SPAN || all.length < 65536 + OVERRUN) return Outcome.Paused;
      const goal = this.goal.length > 0 ? this.goal.subarray(Math.max(this.written + this.shift, 0)) : ahead.subarray(STAGE + 2048);
      const most = Math.min(Math.max(this.full - this.written, 0), MOST_BYTES);
      if (mayBeLiterals && most >= 2 * MOST_TOKENS) {
        const both = literalsIn(d, work, which, token, end, ahead), done = Math.min(both >>> 16, end);
        this.written += both & 0xffff;
        this.credit = Math.min(this.credit + done - token, 1024);
        if (done >= end) break;
        this.hasFewMatches = (this.credit -= 48) > -256;
        this.bit += bitsOf(d, work, which, token, done);
        next = Math.max(done, next);
        mayBeLiterals = false;
        continue;
      }
      mayBeLiterals = this.hasFewMatches && last === end;
      const until = mayBeLiterals ? Math.min(token + 32, last) : last;
      const wide = simd512(), more = early512();
      let count: Token, copied: Token;
      if (wide !== null) copied = place(wide, d, work, (count = evaluate(wide, work, which, token, until, ahead)), all, history, most, goal);
      else if (more === null) copied = place(d, d, work, (count = evaluate(d, work, which, token, until, ahead)), all, history, most, goal);
      else copied = place(at256(more), d, work, (count = evaluate(at256(more), work, which, token, until, ahead)), all, history, most, goal);
      if (copied < count) stop = -1;
      this.written += load16(work, TARGETS + 2 * copied) - history;
      let done = Math.min(token + copied, last);
      if (done >= end) break;
      const hasEnded = done >= last && (stoppedBy & ~63) === Entry.End;
      if (!hasEnded) while (done > next && (load32(work, slot(which, done - 1)) & Entry.Link) !== 0) done--;
      this.bit += bitsOf(d, work, which, token, done);
      if (hasEnded) this.bit += stoppedBy & 63;
      if (token + copied >= last) return hasEnded ? Outcome.BlockEnded : Outcome.Paused;
      if (done <= next && stop < 0) return most < MOST_BYTES ? Outcome.GaveUp : Outcome.Paused;
      next = Math.max(done, next);
      if (stop < 0) continue;
      const entry = load32(work, slot(which, stop));
      const second = load32(work, slot(which, stop + 1));
      if ((entry & Entry.Link) !== 0 && (second & Entry.Stop) === 0) {
        store32(work, slot(which, stop), (second + (entry & 63)) >>> 0);
        store32(work, slot(which, stop + 1), 0);
      } else {
        stoppedBy = entry;
        last = stop;
        mayBeLiterals = false;
        cut(d, work, which, last);
      }
    }
    this.bit = after;
    return null;
  }

  /** `limit` bits of the input count, from the byte of `this.bit` on. */
  private batch(d: Cpu<256, "avx2">, work: Uint8Array, limit: int, length: u16, tables: Tables, out: Uint8Array): Outcome | null {
    const origin = this.bit & ~7;
    const start = this.bit & 7;
    const overlap = Math.min((this.overlap * this.rate) >> 4, length >> 2);
    const share = Math.trunc((length - overlap) / LANES);
    const rows = Math.min(Math.trunc(((share + overlap) * 8) / this.rate) + 2, MOST_ROWS);
    for (let i = 0; i < LANES; i++) ends[i] = 65535 - start - i * share;
    decodeRows(d, work, tables.bits, rows);
    let covered = -10 * share - LANES * start;
    for (let i = 0; i < LANES; i++) covered += 65535 - ends[i];
    this.rate = Math.max((this.rate + Math.trunc((covered * 8) / (LANES * rows)) + 1) >> 1, 16);
    const unused = u64((64 - tables.bits) & 63);
    let added: i32 = 0;
    let first: Token = 0;
    for (let i = 0; i < LANES; i++) {
      let end: Token = 2 * rows;
      let bit: i32 = 65535 - ends[i];
      let link = load32(work, slot(i, end - 1)) & Entry.Link;
      let other: Token = 0;
      let otherBit: i32 = (start + (i + 1) * share) | 0;
      let isInStep = false;
      for (let at = slot(Math.min(i + 1, LANES - 1), 0); i < LANES - 1 && other < 2 * rows; other += 2, at -= 4) {
        const both = (load32(work, at) + load32(work, at + COLUMN)) & 63;
        if (otherBit + both > bit) break;
        otherBit = (otherBit + both) | 0;
      }
      while (i < LANES - 1 && bit <= limit) {
        for (; otherBit < bit && other < 2 * rows; other++) otherBit = (otherBit + (load32(work, slot(i + 1, other)) & 63)) | 0;
        isInStep = otherBit === bit && link === 0 && (load32(work, slot(i + 1, other - 1)) & Entry.Link) === 0;
        if (isInStep || otherBit < bit || end === MOST_TOKENS) break;
        const word = wordAt(work, u64((65535 - bit) & 0xffff));
        const entry = tables.firstOf(load32(work, link + 4 * int((word >> unused) & 0xffffn)), otherBit - bit, word);
        store32(work, slot(i, end) + APART, int(word >> 32n));
        store32(work, slot(i, end++), entry);
        bit = (bit + (entry & 63)) | 0;
        link = entry & Entry.Link;
        added = (added + 1) | 0;
      }
      for (; end > first && (bit > limit || (load32(work, slot(i, end - 1)) & Entry.Link) !== 0); end--)
        bit = (bit - (load32(work, slot(i, end - 1)) & 63)) | 0;
      const outcome = this.write(d, work, out, i, first, end, origin + bit);
      if (outcome !== null) return outcome;
      if (!isInStep && i < LANES - 1) {
        this.overlap = Math.min(this.overlap * 2, 96);
        return (this.failures += 2) > 4 ? Outcome.GaveUp : null;
      }
      first = other;
    }
    this.overlap = Math.min(Math.max(this.overlap + (added > 24 ? 4 : added > 8 ? 0 : -1), 8), 96);
    this.failures = Math.max(this.failures - 1, 0);
    return null;
  }

  /** Whole symbols from `this.bit` on, until the output has come to `enough`. */
  decode(d: Cpu<256, "avx2">, input: Uint8Array, tables: Tables, work: Uint8Array, out: Uint8Array, enough: usize): Outcome {
    while (this.written < enough) {
      const { bit, written } = this;
      const room = Math.min(this.full - written, 1 << 20);
      const length = this.plan(8 * input.length - bit, Math.min(out.length - SPAN - written, room + (room >> 3)));
      if (length < LEAST_BITS) return Outcome.GaveUp;
      const part = input.subarray(bit >> 3, (bit >> 3) + (length >> 3) + (length >> 6) + 96);
      turn(d, part, work);
      const outcome = this.batch(d, work, 8 * part.length, length, tables, out);
      this.decoded += this.bit - bit;
      if (this.written - written >= 1024)
        this.density = Math.max((this.density + Math.trunc(((this.bit - bit) * 15) / (this.written - written))) >> 1, 1);
      if (outcome === Outcome.BlockEnded) this.expected = this.decoded;
      if (outcome !== null) return outcome;
      if (this.bit === bit) return Outcome.GaveUp;
    }
    return Outcome.Paused;
  }
}
