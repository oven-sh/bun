"use dough";
"use on demand";
// From webp/lossy/encoder/{bool_writer,tokens}.rs
import * as V from "dough";
import { int, load16, load32, load64, requires, store32, store64, swap64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { Output } from "../../../lz/output.ts";
import { roomFor } from "../../picture.ts";
import { bitCost, categoryOf, extraBitsIn } from "./costs.ts";
import { MOST_IN_SYMBOL } from "./quads.ts";
import { BANDS, BlockType, DEFAULT_PROBABILITIES, EXTRA_BITS, UPDATE_PROBABILITIES, ZIGZAG } from "./tables.ts";

const enum Step {
  /** All but what is skipped, in 65536ths of the range */
  Kept = 0,
  /** Where the next ranges are */
  Next = 4,
  Shift = 6,
  /** The least range for which that is enough */
  Least = 7,
  Size = 8,
}

/** By symbol, which is twice the probability of `false` out of 256, plus the bit */
function steps(): Uint8Array {
  const all = new Uint8Array(512 * Step.Size);
  for (let symbol = 0; symbol < 512; symbol++) {
    const p = symbol >> 1, isSet = (symbol & 1) !== 0, last = Math.imul(254, p) >> 8;
    const shift = Math.clz32(isSet ? 254 - last : last + 1) - 24, short = ((128 >> shift) - 1) << 8;
    const least = isSet ? Math.trunc(short / (256 - p)) + 1 : Math.trunc((short + p - 1) / Math.max(p, 1));
    store32(all, Step.Size * symbol, isSet ? ((256 - p) << 8) - 1 : 65536);
    store32(all, Step.Size * symbol + Step.Next, ((symbol << 7) | (shift << 16) | (Math.max(least, 127) << 24)) >>> 0);
  }
  return all;
}
const STEPS = steps();

/** By symbol and range: looking it up is the shortest way from one range to the next. */
function nextRanges(): Uint8Array {
  const all = new Uint8Array(65536 + 256), d = V.simd128(), one = V.splat16(d, 1);
  for (let symbol = 0; symbol < 512; symbol++) {
    const p = V.splat16(d, symbol >> 1), factor = V.splat16(d, 1 << (STEPS[Step.Size * symbol + Step.Shift] & 7));
    const next = (first: u8): u16x8 => {
      const range = V.add(V.u16x8(0, 1, 2, 3, 4, 5, 6, 7), V.splat16(d, first)), last = V.shr(V.mul(range, p), 8);
      const size = V.mul((symbol & 1) !== 0 ? V.sub(range, last) : V.add(last, one), factor);
      return V.sub(V.add(size, V.and(size, V.gtSigned(V.splat16(d, 128), size))), one);
    };
    for (let range = 127; range < 255; range += 16) V.store(all, 128 * symbol + range, V.pack16(next(range), next(range + 8)));
  }
  return all;
}
const NEXT_RANGES = nextRanges();

export class BoolWriter {
  /** The bottom of the interval: 8 bits that the range is added to, `pending` above them, and a carry */
  private value: u64 = 0n;
  /** Less one */
  private range: u8 = 254;
  private pending: u32 = 0;
  /** Symbols that are yet to be written */
  private readonly waiting: Inline<Uint16Array, 1032> = new Uint16Array(1032);
  private count: Int<0, 1023> = 0;

  constructor(private readonly out: Output) {}

  private carry(): void {
    const bytes = this.out.bytes;
    for (let at = this.out.length - 1; at >= 0; at--) {
      bytes[at]++;
      if (bytes[at] !== 0) return;
    }
  }

  /** If nothing is waiting */
  writeAll(all: Uint16Array, steps: Uint8Array, highest: Int<511, 4095>): void {
    "use inline";
    const out = this.out, d = V.simd128(), nextRanges = NEXT_RANGES.subarray(0);
    out.makeRoom(all.length + 8);
    requires(steps.length >= (highest + 1) * Step.Size && nextRanges.length >= 65536 + 256);
    let { value, range, pending } = this;
    const step = (token: u16): void => {
      "use inline";
      const at = Step.Size * (token & highest), shift = (steps[at + Step.Shift] + (range < steps[at + Step.Least] ? 1 : 0)) >>> 0;
      value = wrapU64(wrapU64(value + u64((range - (Math.imul(range, load32(steps, at)) >>> 16)) >>> 0)) << u64(shift & 63));
      range = nextRanges.subarray(load16(steps, at + Step.Next))[range];
      pending = (pending + shift) >>> 0;
    };
    const expect = (token: u16): void => {
      "use inline";
      const next = load16(steps, Step.Size * (token & highest) + Step.Next);
      V.prefetch(d, nextRanges, next + 150);
      V.prefetch(d, nextRanges, next + 214);
    };
    // With what stays behind, a carry is rare.
    const flush = (): void => {
      "use inline";
      if (value >> u64((8 + pending) & 63) !== 0n) this.carry();
      const top = wrapU64(value << u64((56 - pending) & 63)), bits = Math.max(pending - 20, 0) & 56;
      store64(out.bytes, out.length, swap64(top));
      out.length += bits >> 3;
      pending = (pending - bits) >>> 0;
      value = wrapU64(top << u64(bits)) >> u64((56 - pending) & 63);
    };
    let i = 0;
    for (; i + 12 <= all.length; i += 4) {
      const some = all.subarray(i, i + 12);
      for (const n of [0, 1, 2, 3] as const) {
        expect(some[8 + n]);
        step(some[n]);
      }
      flush();
    }
    for (; i < all.length; i++) {
      step(all[i]);
      flush();
    }
    this.value = value;
    this.range = range;
    this.pending = pending;
  }

  private catchUp(count: Int<0, 1032>): void {
    "use noinline";
    this.writeAll(this.waiting.subarray(0, count), STEPS, 511);
    this.count = 0;
  }

  /** The first `count` of the symbols */
  writeSome(symbols: u16x8, count: Int<0, 7>): void {
    "use inline";
    V.store(this.waiting, this.count, symbols);
    const all = this.count + count;
    if (all < 1024) this.count = all;
    else this.catchUp(all);
  }

  /** `probability` out of 256 is that of `false`. */
  write(bit: boolean, probability: u8): boolean {
    "use inline";
    this.waiting[this.count] = 2 * probability + (bit ? 1 : 0);
    if (this.count < 1023) this.count++;
    else this.catchUp(1024);
    return bit;
  }

  flag(bit: boolean): boolean {
    return this.write(bit, 128);
  }

  unsigned(value: int, bits: u8): void {
    for (let bit = bits - 1; bit >= 0; bit--) this.flag(((value >> bit) & 1) !== 0);
  }

  optional(value: int, bits: u8): void {
    if (!this.flag(value !== 0)) return;
    this.unsigned(Math.abs(value), bits);
    this.flag(value < 0);
  }

  finish(): void {
    this.catchUp(this.count);
    const all = wrapU64(this.value << u64((48 - this.pending) & 63)), count = Math.max((this.pending + 7) >>> 3, 1) + 2;
    if (all >> 56n !== 0n) this.carry();
    this.out.makeRoom(8);
    for (let i = 0; i < count; i++) this.out.bytes[this.out.length++] = int((all >> u64(48 - 8 * i)) & 255n);
  }
}

/** The quantized coefficients of blocks: 16 levels by row, 16 symbols in bytes, and the end */
export const enum Residual {
  Levels = 0,
  Symbols = 16,
  End = 24,
  Size = 32,
}

const PAGE = 65536;
/** For the tokens of 16 blocks, and those that are only written to be overwritten */
const ROOM = 8192 + 16;
const LEVELS = MOST_IN_SYMBOL + 1;
/** The three trees for a type of block and a band have 33 nodes. Behind them is one for each of these, then for each of `EXTRA_BITS`. */
const FIXED = new Uint8Array([128, 159, 165, 145]);
const SIGN = 2 * 33;

function extraBit(category: Int<0, 3>, i: u8, bit: boolean): u8 {
  return (SIGN + 2 * (FIXED.length + [0, 3, 7, 12][category] + i) + (bit ? 1 : 0)) & 127;
}

/** For each symbol and sign 16 numbers: the tokens, counted from the root, and at the end how many. Of the highest level only the way */
function runs(): Uint16Array {
  const all = new Uint16Array(8192 + 16);
  for (let i = 0; i < 6 * LEVELS; i++) {
    const context = Math.trunc((i >> 1) / LEVELS), level = (i >> 1) % LEVELS;
    let at = 16 * i;
    const put = (node: int, bit: boolean): boolean => ((all[at++] = 2 * node + (bit ? 1 : 0)), bit);
    const branch = (node: u8, bit: boolean): boolean => put(11 * context + node, bit);
    if (context !== 0) branch(0, true);
    if (!branch(1, level !== 0) || !branch(2, level > 1)) {
    } else if (!branch(3, level > 4)) {
      if (branch(4, level !== 2)) branch(5, level === 4);
    } else if (branch(6, level > 10)) {
      const category = categoryOf(level), count = extraBitsIn(category);
      branch(branch(8, category >= 2) ? 10 : 9, category % 2 === 1);
      for (let n = 0; n < count && category < 3; n++) all[at++] = extraBit(category, n, (((level - 3) >> (count - 1 - n)) & 1) !== 0);
    } else if (branch(7, level > 6)) {
      put(35, level >= 9);
      put(36, level % 2 === 0);
    } else put(34, level === 6);
    if (level !== 0 && level !== MOST_IN_SYMBOL) put(33, (i & 1) !== 0);
    all[16 * i + 15] = at - 16 * i;
  }
  return all;
}
const RUNS = runs();

/** 16 times for each type of block and position */
function roots(): Uint16Array {
  const all = new Uint16Array(1024);
  for (let i = 0; i < 1024; i++) all[i] = 128 * (8 * (i >> 8) + BANDS[Math.max((i >> 4) & 15, i >> 8 === BlockType.LumaWithoutDc ? 1 : 0)]);
  return all;
}
const ROOTS = roots();

function halved(counts: u32): u32 {
  "use noinline";
  return ((counts + 1) >>> 1) & 0x7fff7fff;
}

/** What follows the way to the highest level */
function putBeyond(room: Uint16Array, root: u16, level: u16): void {
  const beyond = Math.min(level, 65536 - level) - MOST_IN_SYMBOL;
  for (let i = 0; i < 11; i++) room[i] = root + extraBit(3, i, ((beyond >> (10 - i)) & 1) !== 0);
  room[11] = root + SIGN + (level >> 15);
}

/**
 * The coefficients as bits whose probabilities are only known once all have been seen. A token is twice the number of a node, plus the bit.
 * Each type of block and band has 64 numbers.
 */
export class Tokens {
  private readonly pages: Lasting<Uint16Array>[] = [];
  private page: Lasting<Uint16Array>;
  private length: usize = 0;
  private counted: usize = 0;
  /** How often a node was visited in the upper half of 4 bytes, and how often with a 1 in the lower */
  private readonly statistics: Lasting<Uint8Array> = new Uint8Array(8192);
  /** Of the runs for a block */
  private readonly places: Inline<Uint16Array, 16> = new Uint16Array(16);

  constructor(macroblocks: int) {
    this.page = new Uint16Array(ROOM + Math.min(64 * macroblocks, PAGE));
  }

  private count(): void {
    const statistics = this.statistics;
    for (const token of this.page.subarray(this.counted, this.length)) {
      const at = 2 * (token & 4094);
      let counts = load32(statistics, at);
      if (counts >= 0xfffe0000) counts = halved(counts);
      store32(statistics, at, (counts + (token & 1) + 0x10000) >>> 0);
    }
    this.counted = this.length;
  }

  private turnPage(): void {
    this.count();
    this.pages.push(this.page.subarray(0, this.length));
    this.page = new Uint16Array(roomFor(this.page.length, 2));
    this.length = this.counted = 0;
  }

  /** Of 16 blocks at most */
  record<W extends Width>(d: Cpu<W>, type: BlockType, residuals: Uint16Array): void {
    if (this.page.length - this.length < ROOM) this.turnPage();
    const narrow = V.at128(d), places = this.places, first = type === BlockType.LumaWithoutDc ? 1 : 0, roots = 256 * type;
    const room = this.page.subarray(this.length, this.length + ROOM), below = V.splat8(narrow, MOST_IN_SYMBOL - 1);
    requires(room.length >= ROOM && RUNS.length >= 8192 + 16 && ROOTS.length >= 1024);
    let length: Int<0, 8191> = 0;
    for (let at = 0; at + Residual.Size <= residuals.length; at += Residual.Size) {
      const end = (residuals[at + Residual.End] >> 2) & 31;
      if (end !== 0) {
        const symbols = V.as8(V.load(narrow, residuals, at + Residual.Symbols));
        const levels = V.packSigned16(V.load(narrow, residuals, at), V.load(narrow, residuals, at + 8));
        const signs = V.and(V.shuffle(levels, V.u8x16(0, 1, 4, 8, 5, 2, 3, 6, 9, 12, 13, 10, 7, 11, 14, 15)), V.splat8(narrow, 128));
        V.store(places, 0, V.shr(V.as16(V.zipLow(signs, symbols)), 3));
        V.store(places, 8, V.shr(V.as16(V.zipHigh(signs, symbols)), 3));
        // The first context has no "not the end", for elsewhere it comes behind a zero.
        room[length] = ROOTS[roots] | 1;
        length = (length + (places[first] < 32 * LEVELS ? 1 : 0)) & 8191;
        const each = (mayBeHigh: boolean): void => {
          "use inline";
          for (let position = first; position < Math.min(end, 16); position++) {
            const run = places[position] & 8176, root = roots + 16 * position;
            for (let i = 0; i < 16; i += d.bytes >> 1)
              V.store(room, length + i, V.add(V.load(d, RUNS, run + i), V.load(d, ROOTS, root + i)));
            length = (length + RUNS[run + 15]) & 8191;
            if (!mayBeHigh || (run >> 5) % LEVELS !== MOST_IN_SYMBOL) continue;
            putBeyond(room.subarray(length), ROOTS[root], residuals[at + (ZIGZAG[position] & 15)]);
            length = (length + 12) & 8191;
          }
        };
        if (V.isZero(V.subSaturated(V.min8(levels, V.sub(V.splat8(narrow, 0), levels)), below))) each(false);
        else each(true);
      }
      room[length] = ROOTS[roots + 16 * (end & 15)] + 22 * (residuals[at + Residual.End] & 3);
      length = (length + (end < 16 ? 1 : 0)) & 8191;
    }
    this.length += length;
  }

  /** Those that suit the tokens so far, where they are worth storing */
  probabilities(): Uint8Array {
    const all = DEFAULT_PROBABILITIES.slice(), updates = UPDATE_PROBABILITIES;
    this.count();
    for (let tree = 0; tree < 96; tree++) {
      const from = 256 * Math.trunc(tree / 3) + 44 * (tree % 3);
      // Every way through a tree takes in one of the first two nodes.
      if (load64(this.statistics, from) === 0n) continue;
      for (let node = 0; node < 11; node++) {
        const i = 11 * tree + node, counts = load32(this.statistics, from + 4 * node), ones = counts & 0xffff, total = counts >>> 16;
        if (total === 0) continue;
        const cost = (p: u8): int => ones * bitCost(true, p) + (total - ones) * bitCost(false, p);
        const fitting = (255 - Math.trunc((255 * ones) / total)) & 255;
        if (cost(all[i]) + bitCost(false, updates[i]) > cost(fitting) + bitCost(true, updates[i]) + 2048) all[i] = fitting;
      }
    }
    return all;
  }

  writeTo(out: Output, probabilities: Uint8Array): void {
    const steps = new Uint8Array(4096 * Step.Size), writer = new BoolWriter(out), d = V.simd128();
    const put = (token: int, probability: u8): void =>
      V.store(steps, Step.Size * (token & 4094), V.load(d, STEPS, 2 * Step.Size * probability));
    for (let i = 0; i < 4; i++) put(SIGN + 2 * i, FIXED[i]);
    for (let i = 0; i < 64; i++) if (EXTRA_BITS[i] !== 0) put(extraBit((i >> 4) & 3, i & 15, false), EXTRA_BITS[i]);
    for (let root = 0; root < 32; root++) {
      steps.copyWithin(Step.Size * (128 * root + SIGN), Step.Size * SIGN, Step.Size * 128);
      for (let node = 0; node < 33; node++) put(128 * root + 2 * node, probabilities[33 * root + node]);
    }
    this.pages.push(this.page.subarray(0, this.length));
    for (const page of this.pages) writer.writeAll(page, steps, 4095);
    writer.finish();
  }
}
