"use dough";
// Prefix codes, and how they are described
import { add, addSaturatedSigned16, and, andNot, as16, as32, as8, at128, bitOf, check, ctz64, eq, evens32, floatBits } from "dough";
import { gtSigned, i64, int, lane, load, load16, load32, load64, loadBlock, maxSigned16, min8, minSigned16, mul, mulAdd16 } from "dough";
import { or, pack16, packSigned32, repeat, requires, shl, shr, shrSigned, shuffle, splat32, splat8, store, store16, store32 } from "dough";
import { store64, sub, sum8, topBits32, u64, u8x16, wrapU64 } from "dough";
import { all, all16, bitsOfMask, bitsOfMask16, four, halves, lowest, narrowed, signed16, sum, words } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { runTokens } from "./constants.ts";
import { log2Times256 } from "./costs.ts";
import { appendSetBits } from "./index.ts";
import { DESCRIPTIONS, FIXED_CODES, LENGTHS, LOCAL, NO_DISTANCE, SHARES, TOKEN_CODES, UNIT_VECTORS, WORK } from "./layout.ts";
import { ZERO_RUN_SIZES, ZERO_RUNS } from "./layout.ts";

type Place = Int<0, 524288>;
type Size = Int<0, 704>;

export class Writer {
  at: usize;
  /** At the top */
  bits: u64;
  /** In the low byte */
  count: u64;

  constructor(out: Uint8Array, position: usize) {
    this.at = Math.trunc(position / 8);
    this.count = u64(position & 7);
    this.bits = wrapU64(wrapU64(u64(out[this.at]) << 56n) << (8n - this.count));
  }

  /** The bits are at the top, and their number at the bottom. */
  add(code: u64): void {
    "use inline";
    this.bits = (this.bits >> (code & 63n)) | code;
    this.count = wrapU64(this.count + code);
  }

  addLow(value: u64, length: Int<0, 63>): void {
    "use inline";
    this.bits = (this.bits >> u64(length)) | wrapU64(wrapU64(value << 1n) << u64(63 - length));
    this.count = wrapU64(this.count + u64(length));
  }

  /** For up to 58 bits */
  flush(out: Uint8Array): void {
    "use inline";
    store64(out, this.at, this.bits >> (wrapU64(0n - this.count) & 63n));
    this.at += int(this.count & 63n) >> 3;
    this.count &= 7n;
  }

  write(out: Uint8Array, length: Int<0, 63>, value: u64): void {
    this.addLow(value, length);
    this.flush(out);
  }

  finish(out: Uint8Array): usize {
    store64(out, this.at, (this.bits >> 56n) >> (8n - this.count));
    return this.at * 8 + int(this.count & 7n);
  }
}

const KEYS = LOCAL;
const SYMBOLS = KEYS + 4 * 736;
const WORDS = SYMBOLS + 2 * 736;
const SIZES = WORDS + 2 * 736;
const IDEAL = SIZES + 2 * 736;
const MORE = IDEAL + 2 * 736;
const TOKENS = MORE + 2 * 736;
const BY_LENGTH = TOKENS + 768;
const FIRST_CODES = BY_LENGTH + 32;
const TOKEN_LENGTHS = FIRST_CODES + 32;
const FITTED_TOKENS = TOKEN_LENGTHS + 32;
const STEP = 16;
const FIXED_TOKENS = 0xfffff59967ffcn;

/** Of numbers up to 15, in a table that starts with zero */
function lookUp(low: u8x32, high: u8x32, index: u16x16): u16x16 {
  "use inline";
  return as16(or(shuffle(low, as8(index)), shuffle(high, as8(shl(index, 8)))));
}

function bitsReversed(d: D, v: u16x16): u16x16 {
  "use inline";
  const nibbles = repeat(d, u8x16(0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15));
  const low = shuffle(as8(shl(as16(nibbles), 4)), and(as8(v), splat8(d, 15))),
    high = shuffle(nibbles, and(as8(shr(v, 4)), splat8(d, 15)));
  const bytes = as16(or(low, high));
  return or(shl(bytes, 8), shr(bytes, 8));
}

/**
 * Rounds what each symbol should take, all at the lowest fraction that makes a code, and shortens those next in line while there is room.
 * The keys are followed by zeros up to a multiple of 16. The codes are at the top.
 */
function makeCode(d: D, w: Uint8Array, size: Size, limit: Int<3, 14>): void {
  "use noinline";
  requires(w.length >= WORK);
  const n = (value: int): u16x16 => all16(d, value);
  const sumOf = (v: u16x16): i32 => sum(mulAdd16(v, n(1))) | 0;
  const rounded = (i: u16, added: int): u16x16 =>
    minSigned16(maxSigned16(shrSigned(addSaturatedSigned16(halves(d, w, IDEAL + 2 * i), n(added)), 8), n(1)), n(limit));
  const lowShares = repeat(d, u8x16(0, 0, 0, 0, 0, 0, 0, 128, 64, 32, 16, 8, 4, 2, 1, 0)),
    highShares = repeat(d, u8x16(0, 32, 16, 8, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0));
  // Of all codes, relative to that of one with 14 bits
  const share = (length: u16x16): u16x16 => lookUp(lowShares, highShares, length);
  let total = all(d, 0);
  for (let i = 0; i < size; i += 8) total = add(total, words(d, w, KEYS + 4 * i));
  const whole = log2Times256(d, all(d, sum(total)));
  let least = n(0);
  for (let i = 0; i < size; i += 16) {
    const ideal = (at: u16): u32x8 => sub(whole, log2Times256(d, words(d, w, KEYS + 4 * at)));
    store(w, IDEAL + 2 * i, narrowed(ideal(i), ideal(i + 8)));
    const up = share(rounded(i, 256));
    store(w, MORE + 2 * i, sub(share(rounded(i, 0)), up));
    least = add(least, up);
  }
  // The lanes after the end get the longest codes.
  const room = (1 << 14) + (((0 - size) & 15) << (14 - limit));
  let below = 0,
    left = room - sumOf(least);
  for (const stride of [4 * STEP, STEP] as const) {
    let a = n(0),
      b = a,
      c = a;
    for (let i = 0; i < size; i += 16) {
      const fraction = and(halves(d, w, IDEAL + 2 * i), n(255)),
        more = halves(d, w, MORE + 2 * i);
      a = add(a, and(gtSigned(n(below + stride), fraction), more));
      b = add(b, and(gtSigned(n(below + 2 * stride), fraction), more));
      c = add(c, and(gtSigned(n(below + 3 * stride), fraction), more));
    }
    below += stride * (bitOf(sumOf(a) <= left) + bitOf(sumOf(b) <= left) + bitOf(sumOf(c) <= left));
  }
  let added = 256 - STEP - below;
  do {
    added += STEP;
    let taken = n(0);
    for (let i = 0; i < size; i += 16) {
      store(w, SIZES + 2 * i, rounded(i, added));
      taken = addSaturatedSigned16(taken, share(rounded(i, added)));
    }
    left = room - sumOf(taken);
  } while (left < 0);
  for (let less = 2 * STEP, before = -1; left !== 0; less = Math.min(4 * less, 1 << 14)) {
    if (less === 1 << 14) {
      if (before === left) break;
      before = left;
    }
    for (let first = 0; first < size; first += 64) {
      let next = 0n;
      for (let i = first; i < Math.min(first + 64, size); i += 16) {
        const length = halves(d, w, SIZES + 2 * i);
        const mayShrink = andNot(gtSigned(length, rounded(i, added - less)), gtSigned(share(length), n(left)));
        next |= wrapU64(u64(bitsOfMask16(mayShrink)) << u64(i & 63));
      }
      for (; next !== 0n && left !== 0; next &= next - 1n) {
        const at = SIZES + 2 * (first + ctz64(next));
        const taken = 1 << (14 - load16(w, at));
        store16(w, at, (load16(w, at) - bitOf(taken <= left)) & 0xffff);
        left -= taken <= left ? taken : 0;
      }
    }
  }
  let seen = n(0);
  for (let i = 0; i < size; i++) {
    const length = load16(w, SIZES + 2 * i) & 15;
    store(w, BY_LENGTH, seen);
    store16(w, WORDS + 2 * i, load16(w, BY_LENGTH + 2 * length));
    seen = add(seen, halves(d, w, UNIT_VECTORS + 32 * length));
  }
  store(w, BY_LENGTH, seen);
  store(w, FIRST_CODES, n(0));
  for (let length = 2, first = 0; length < 15; length++) {
    first = (first + load16(w, BY_LENGTH + 2 * length - 2)) << 1;
    w[FIRST_CODES + length] = first;
    w[FIRST_CODES + 16 + length] = first >> 8;
  }
  const low = loadBlock(d, w, FIRST_CODES),
    high = loadBlock(d, w, FIRST_CODES + 16);
  for (let i = 0; i < size; i += 16) {
    store(w, WORDS + 2 * i, bitsReversed(d, add(lookUp(low, high, halves(d, w, SIZES + 2 * i)), halves(d, w, WORDS + 2 * i))));
  }
}

/** Gives codes of one length to each group of eight among 32 symbols that had better have them. A bit for each group */
function flatten(d: D, w: Uint8Array, counts: Place): u8 {
  "use noinline";
  requires(w.length >= WORK);
  const e = at128(d);
  const narrow = (i: u8): u8x16 => {
    const eight = (at: u8): u16x8 => packSigned32(four(d, w, counts + at), four(d, w, counts + at + 16));
    return min8(pack16(eight(i), eight(i + 32)), splat8(e, 15));
  };
  const low = narrow(0),
    high = narrow(64);
  const sums = (a: u8x16, b: u8x16): u32x4 => evens32(as32(sum8(a)), as32(sum8(b)));
  // 4 * n * log2(n), and less what it takes to describe a length
  const table = u8x16(10, 0, 8, 19, 32, 46, 62, 79, 96, 114, 133, 152, 172, 192, 213, 255);
  const total = sums(low, high),
    spread = sums(shuffle(table, low), shuffle(table, high));
  const log = sub(shrSigned(floatBits(total), 18), splat32(e, (127 + 3) * 32 - 2));
  const full = sums(eq(low, splat8(e, 15)), eq(high, splat8(e, 15)));
  const flat = int(topBits32(gtSigned(splat32(e, 8 * 70), sub(shl(add(spread, full), 3), mul(total, log)))) & 15n);
  for (let left = flat; left !== 0; left &= left - 1) {
    const group = lowest(left) & 3;
    store(w, counts + 32 * group, all(d, Math.max(1, (lane(total, group) + 4) >>> 3)));
  }
  return flat;
}

function listUsed(d: D, w: Uint8Array, counts: Place, size: Size, flattened: u32): Size {
  "use inline";
  requires(w.length >= WORK);
  let used: Int<0, 1023> = 0;
  for (let first = 0; first < size; first += 32) {
    const zeros = (i: u8): u8 => bitsOfMask(eq(words(d, w, counts + 4 * (first + i)), all(d, 0)));
    const a = zeros(0),
      b = zeros(8),
      c = zeros(16),
      e = zeros(24);
    if ((a & b & c & e) === 255) continue;
    const flat = first < flattened ? flatten(d, w, counts + 4 * first) : 0;
    const append = (none: u8, group: Int<0, 3>): void => {
      used = (used + appendSetBits(d, w, (~none | (0 - ((flat >> group) & 1))) & 255, first + 8 * group, SYMBOLS + 2 * used)) & 1023;
    };
    append(a, 0);
    append(b, 1);
    append(c, 2);
    append(e, 3);
  }
  return used;
}

function tokenize(d: D, w: Uint8Array, used: Size): Int<0, 1023> {
  "use inline";
  requires(w.length >= WORK);
  let count: Int<0, 1023> = 0,
    expected = 0,
    previous = 8;
  store64(w, SYMBOLS + 2 * used, 0n);
  store64(w, SIZES + 2 * used, 0n);
  for (let i = 0; i < used; i++) {
    const symbol = load16(w, SYMBOLS + 2 * i),
      length = load16(w, SIZES + 2 * i);
    const zeros = (symbol - expected) & 1023;
    store32(w, TOKENS + count, load32(w, ZERO_RUNS + 4 * zeros));
    count = (count + w[ZERO_RUN_SIZES + zeros]) & 1023;
    const isSame = wrapU64(load64(w, SIZES + 2 * i) << 16n) === wrapU64(u64(previous) * 0x0001000100010000n);
    if ((bitOf(isSame) & bitOf(load16(w, SYMBOLS + 2 * i + 4) === symbol + 2)) !== 0) {
      let run = 3;
      while (run < 86 && load16(w, SYMBOLS + 2 * (i + run)) === symbol + run && load16(w, SIZES + 2 * (i + run)) === length) run++;
      run -= bitOf(run === 7);
      const repeats = runTokens(run, 16);
      store32(w, TOKENS + count, repeats);
      count = (count + 4 - (Math.clz32(repeats) >> 3)) & 1023;
      i += run - 1;
      expected = symbol + run;
      previous = 0;
    } else {
      w[TOKENS + count] = previous = length;
      count = (count + 1) & 1023;
      expected = symbol + 1;
    }
  }
  store(w, TOKENS + count, splat8(d, 31));
  return count;
}

function writeTokens(w: Uint8Array, count: Int<0, 1023>, codes: Place, writer: Writer, out: Uint8Array): void {
  "use inline";
  requires(w.length >= WORK);
  writer.flush(out);
  let { at, bits, count: filled } = writer;
  for (let i = 0; i < count; i += 6) {
    for (const j of [0, 1, 2, 3, 4, 5] as const) {
      const token = w[TOKENS + i + j];
      const code = wrapU64(load64(w, codes + 8 * (token & 31)) + wrapU64(u64(token >> 5) << 61n));
      bits = (bits >> (code & 63n)) | code;
      filled = wrapU64(filled + code);
    }
    store64(out, at, bits >> (wrapU64(0n - filled) & 63n));
    at += int(filled & 63n) >> 3;
    filled &= 7n;
  }
  writer.at = at;
  writer.bits = bits;
  writer.count = filled;
}

const ORDER: Inline<Uint8Array, 18> = new Uint8Array([1, 2, 3, 4, 0, 5, 17, 6, 16, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
const LENGTH_CODES: Inline<Uint8Array, 8> = new Uint8Array([0, 7, 6, 8, 4, 15, 0, 0]);
const LENGTH_SIZES: Inline<Uint8Array, 8> = new Uint8Array([2, 4, 3, 2, 2, 4, 0, 0]);

function describeTokens(d: D, w: Uint8Array, count: Int<0, 1023>, writer: Writer, out: Uint8Array): void {
  requires(w.length >= WORK);
  let used: Int<0, 31> = 0;
  for (let symbol = 0; symbol < 18; symbol++) {
    let same = splat8(d, 0);
    for (let i = 0; i < count; i += 32) same = sub(same, eq(and(load(d, w, TOKENS + i), splat8(d, 31)), splat8(d, symbol)));
    const total = sum(as32(sum8(same)));
    store16(w, SYMBOLS + 2 * used, symbol);
    store32(w, KEYS + 4 * used, total);
    used = (used + bitOf(total !== 0)) & 31;
  }
  store(w, KEYS + 4 * used, all(d, 0));
  store(w, KEYS + 4 * used + 32, all(d, 0));
  w.fill(0, TOKEN_LENGTHS, FITTED_TOKENS + 256);
  if (used === 1) {
    const symbol = load16(w, SYMBOLS);
    w[TOKEN_LENGTHS + symbol] = 1;
    store64(w, FITTED_TOKENS + 8 * symbol, symbol === 16 ? 2n : 0n);
  } else {
    makeCode(d, w, used, 5);
    for (let i = 0; i < used; i++) {
      const symbol = load16(w, SYMBOLS + 2 * i) & 31,
        length = load16(w, SIZES + 2 * i);
      const extra = symbol < 16 ? 0 : symbol - 14;
      w[TOKEN_LENGTHS + symbol] = length;
      store64(w, FITTED_TOKENS + 8 * symbol, (wrapU64(u64(load16(w, WORDS + 2 * i)) << 48n) >> u64(extra)) + u64(length + extra));
    }
  }
  const skipped = (w[TOKEN_LENGTHS + 1] | w[TOKEN_LENGTHS + 2]) !== 0 ? 0 : w[TOKEN_LENGTHS + 3] !== 0 ? 2 : 3;
  let stored: Int<0, 18> = 18;
  while (used > 1 && w[TOKEN_LENGTHS + ORDER[stored - 1]] === 0) stored--;
  writer.addLow(u64(skipped), 2);
  for (let i = skipped; i < stored; i++) {
    const length = w[TOKEN_LENGTHS + ORDER[i]] & 7;
    writer.add(wrapU64(u64(LENGTH_CODES[length]) << 60n) | u64(LENGTH_SIZES[length]));
    if (i === 9) writer.flush(out);
  }
}

/** `size` is a multiple of 32. With extra bits, a code is to be added to its symbol, which has them at the top. 0 stands for none. */
export function writeCode(
  d: D,
  w: Uint8Array,
  counts: Place,
  size: Size,
  flattened: u32,
  symbolBits: Int<0, 31>,
  extraBits: Place,
  isHasty: boolean,
  codes: Place,
  writer: Writer,
  out: Uint8Array,
): void {
  "use noinline";
  requires(w.length >= WORK);
  w.fill(0, codes, codes + 8 * size);
  const used = listUsed(d, w, counts, size, flattened);
  if (used <= 1) {
    const symbol = used !== 0 ? load16(w, SYMBOLS) & 1023 : 0;
    store64(w, codes + 8 * symbol, extraBits !== 0 ? wrapU64(i64(w[extraBits + symbol] - symbol)) : 0n);
    return writer.write(out, 4 + symbolBits, u64(1 | (symbol << 4)));
  }
  for (let i = 0; i < used; i++) store32(w, KEYS + 4 * i, load32(w, counts + 4 * load16(w, SYMBOLS + 2 * i)));
  store(w, KEYS + 4 * used, all(d, 0));
  store(w, KEYS + 4 * used + 32, all(d, 0));
  // So that four literals fit in one write
  makeCode(d, w, used, used <= 4 ? 3 : extraBits !== 0 ? 14 : 12);
  for (const hasExtra of [false, true] as const) {
    for (let i = hasExtra === (extraBits !== 0) ? 0 : used; i < used; i++) {
      const symbol = load16(w, SYMBOLS + 2 * i) & 1023,
        code = wrapU64(u64(load16(w, WORDS + 2 * i)) << 48n),
        length = load16(w, SIZES + 2 * i);
      const extra = hasExtra ? w[extraBits + symbol] : 0;
      store64(w, codes + 8 * symbol, wrapU64((code >> u64(extra & 63)) + u64(length + extra) - u64(hasExtra ? symbol : 0)));
    }
  }
  if (used <= 4) {
    writer.write(out, 4, u64(1 | ((used - 1) << 2)));
    for (let length = 1; length < 4; length++) {
      for (let i = 0; i < used; i++)
        if (load16(w, SIZES + 2 * i) === length) writer.write(out, symbolBits, u64(load16(w, SYMBOLS + 2 * i)));
    }
    return writer.write(out, bitOf(used === 4), u64(bitOf(load32(w, SIZES) !== 0x20002)));
  }
  const count = tokenize(d, w, used);
  if (isHasty) {
    writer.write(out, 26, FIXED_TOKENS & 0x3ffffffn);
    writer.addLow(FIXED_TOKENS >> 26n, 26);
    return writeTokens(w, count, TOKEN_CODES, writer, out);
  }
  describeTokens(d, w, count, writer, out);
  writeTokens(w, count, FITTED_TOKENS, writer, out);
}

/** Where the codes are, or 0 if it pays to build one */
export function writeFixedCode(
  d: D,
  w: Uint8Array,
  fixed: u16,
  symbols: Size,
  tokens: Place,
  count: u16,
  counts: Place,
  haste: u16,
  writer: Writer,
  out: Uint8Array,
): Place {
  "use noinline";
  requires(w.length >= WORK);
  if (count > 255 || count < (haste > 200 ? 3 : 5)) return 0;
  let used = count;
  if (symbols === 64) {
    used -= load32(w, counts + 4 * NO_DISTANCE);
    store32(w, counts + 4 * NO_DISTANCE, 0);
  }
  let fitted = ((Math.imul(used, lane(log2Times256(d, all(d, used)), 0)) | 0) / 16) | 0;
  let both = load32(w, fixed + DESCRIPTIONS) | (load32(w, fixed + DESCRIPTIONS + 32) << 16);
  for (let i = 0; i < count; i++) {
    const symbol = load16(w, tokens + 16 * i);
    both = (both + load32(w, fixed + LENGTHS + 4 * symbol)) | 0;
    fitted = (fitted + signed16(w, fixed + SHARES + 2 * w[counts + 4 * symbol])) | 0;
  }
  const which = bitOf(both >>> 16 < (both & 0xffff));
  if (((both >>> (16 * which)) & 0xffff) > ((fitted / 16) | 0) + haste) return 0;
  const size = load32(w, fixed + DESCRIPTIONS + 32 * which);
  check(size < 100);
  writer.write(out, Math.min(size, 48), load64(w, fixed + DESCRIPTIONS + 32 * which + 8));
  writer.write(out, Math.max(size, 48) - 48, load64(w, fixed + DESCRIPTIONS + 32 * which + 16));
  return fixed + FIXED_CODES + 8 * symbols * which;
}
