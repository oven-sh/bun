"use dough";
// The scans of `jpeg_simple_progression()`, from jpeg/progressive_encoder.rs. One pass collects the symbols of all, for optimal tables.
import * as V from "dough";
import { check, ctz64, int, popcount64, store64, swap64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import type { Output } from "../../lz/output.ts";
import { roomFor } from "../picture.ts";
import { AC_CLASS, BitWriter, extraBits, MARGIN, ROOM, sizeOf, writeHuffmanTable, writeScanHeader } from "./encoder.ts";
import type { Strips } from "./encoder.ts";
import { Spec } from "./huffman.ts";
import { blockAt, placeOf, withoutLowest } from "./input.ts";
import { band } from "./progressive.ts";

const BATCH = 64;
const MOST_TOKENS_IN_BLOCK = 80;
const ZRL = 0xf0;
/** For tokens that are only bits */
const NO_SYMBOL = 0xff;
/** The first DC scan has two tables. */
const CHROMA_DC = 16;
const MOST_TOKEN_BITS = 19;
const MOST_EOB_RUN_BITS = 1000 - 63;
const ALL = 0xffffffffffffffffn;

const MOST_TOKEN_BYTES = 5;
const FROM_TOP: Inline<Uint8Array, 64> = new Uint8Array(64);
for (let i = 0; i < 64; i++) FROM_TOP[i] = 63 - i;

/** The bits of `word` that are `chosen`, the lowest at the top */
function picked<W extends Width>(d: Cpu<W>, word: u64, chosen: u64): u64 {
  "use inline";
  const wide = V.withAvx512(d) === null ? null : V.simd512();
  if (wide !== null) {
    const together = V.compress(wide, V.chooseBits(wide, word, V.splat8(wide, 255), V.splat8(wide, 0)), chosen);
    return V.topBits(V.permute8(wide, together, V.load(wide, FROM_TOP, 0)));
  }
  let bits = 0n;
  for (let left = chosen; left !== 0n; left &= left - 1n) bits = wrapU64(bits << 1n) | ((word >> u64(ctz64(left) & 63)) & 1n);
  return wrapU64(bits << u64((64 - popcount64(chosen)) & 63));
}

function token(symbol: u8, count: u8, bits: u32): u32 {
  "use inline";
  return (symbol | (count << 8) | (bits << 13)) >>> 0;
}

function writeTokens<W extends Width>(d: Cpu<W>, w: BitWriter, codes: Uint32Array, tokens: Uint32Array): void {
  const bytes = w.bytes;
  check(bytes.length >= 32768 + MARGIN && codes.length >= 256);
  let bits = w.bits, end: u32 = w.end;
  for (const t of tokens) {
    const entry = codes[t & 255], count = (t >> 8) & 31, length = (entry & 31) + count;
    bits = wrapU64(bits << u64(length)) | wrapU64(u64(entry >>> 8) << u64(count)) | u64(t >>> 13);
    end = (end + length) >>> 0;
    store64(bytes, (end >>> 3) & 32767, swap64(wrapU64(bits << u64(~end & 7))));
  }
  w.bits = bits;
  w.end = end & 0x3ffff;
  w.makeRoom();
}

class Tokens {
  private tokens: Uint32Array = new Uint32Array(0);
  private length: u32 = 0;
  private readonly frequencies: Inline<Uint32Array, 256> = new Uint32Array(256);
  /** The run that is pending, the token that is reserved for it, and how many correction bits follow that */
  private eobRun: u16 = 0;
  private eobRunAt: u32 = 0;
  private eobRunBits: u16 = 0;

  makeRoom(count: u32): void {
    if (this.length + count <= this.tokens.length) return;
    const larger = new Uint32Array(roomFor(2 * (this.length + count), 4));
    larger.set(this.tokens.subarray(0, this.length));
    this.tokens = larger;
  }

  push(symbol: u8, count: u8, bits: u32): void {
    "use inline";
    this.frequencies[symbol]++;
    this.tokens[this.length++] = token(symbol, count, bits);
  }

  /** Followed by the `count` highest of `bits` */
  private pushLong<W extends Width>(d: Cpu<W>, symbol: u8, count: u8, bits: u64): void {
    "use inline";
    let [next, left, rest] = [symbol, count, bits];
    for (; left > MOST_TOKEN_BITS; left -= MOST_TOKEN_BITS) {
      this.push(next, MOST_TOKEN_BITS, int(rest >> 45n));
      next = NO_SYMBOL;
      rest = wrapU64(rest << 19n);
    }
    this.push(next, left, int(((rest >> 1n) >> u64(63 - left)) & 0x7ffffn));
  }

  private extendEobRun<W extends Width>(d: Cpu<W>, count: u8, bits: u64): void {
    if (this.eobRun++ === 0) this.eobRunAt = this.length++;
    if (count !== 0) this.pushLong(d, NO_SYMBOL, count, bits);
    this.eobRunBits += count;
    if (this.eobRun === 0x7fff || this.eobRunBits > MOST_EOB_RUN_BITS) this.closeEobRun();
  }

  private closeEobRun(): void {
    if (this.eobRun === 0) return;
    const count = 31 - Math.clz32(this.eobRun);
    this.frequencies[count << 4]++;
    this.tokens[this.eobRunAt] = token(count << 4, count, this.eobRun ^ (1 << count));
    this.eobRun = this.eobRunBits = 0;
  }

  /** `nonzero` marks what is nonzero after the shift. */
  addFirst<W extends Width>(d: Cpu<W>, block: Int16Array, nonzero: u64, first: Int<1, 63>, last: Int<1, 63>, shift: Int<1, 2>): void {
    let left = nonzero & band(first, last), previous = first - 1;
    if (left !== 0n) this.closeEobRun();
    for (; left !== 0n; left &= left - 1n) {
      const k = ctz64(left), whole = block[placeOf(k)];
      const value = (whole + ((whole >> 31) & ((1 << shift) - 1))) >> shift, size = sizeOf(value);
      let run = k - previous - 1;
      for (; run > 15; run -= 16) this.push(ZRL, 0, 0);
      this.push(((run << 4) | size) & 255, size, extraBits(value, size));
      previous = k;
    }
    if (previous !== last) this.extendEobRun(d, 0, 0n);
  }

  /** Refines all AC coefficients by the plane `bit`. `higher` marks those that have higher bits. */
  addRefinement<W extends Width>(d: Cpu<W>, higher: u64, bit: u64, negative: u64): void {
    let ahead = ALL - 1n;
    const known = higher & ahead, unknown = known ^ ALL;
    let fresh = bit & unknown & ahead, corrections = picked(d, bit, known);
    if (fresh !== 0n) this.closeEobRun();
    while (fresh !== 0n) {
      const through = fresh ^ (fresh - 1n);
      let run = popcount64(ahead & through & unknown) - 1;
      for (; run > 15; run -= 16) {
        const zeros = withoutLowest(ahead & unknown, 15), part = zeros ^ wrapU64(zeros - 1n), count = popcount64(ahead & part & known);
        this.pushLong(d, ZRL, count, corrections);
        corrections = wrapU64(corrections << u64(count & 63));
        ahead &= part ^ ALL;
      }
      const count = popcount64(ahead & through & known), sign = V.either64((negative & fresh & through) === 0n, 1n << 63n, 0n);
      this.pushLong(d, ((run << 4) | 1) & 255, 1 + count, sign | (corrections >> 1n));
      corrections = wrapU64(corrections << u64(count & 63));
      ahead &= through ^ ALL;
      fresh &= through ^ ALL;
    }
    if (ahead !== 0n) this.extendEobRun(d, popcount64(ahead & known), corrections);
  }

  /** The symbols of the second table come after those of the first. */
  write(out: Output, specs: Spec[]): void {
    const codes: Inline<Uint32Array, 256> = new Uint32Array(256), w = new BitWriter(out);
    for (const [i, spec] of specs.entries())
      spec.forEachCode((symbol, code, length) => void (codes[(CHROMA_DC * i + symbol) & 255] = (code << 8) | length));
    const step = Math.trunc(ROOM / MOST_TOKEN_BYTES);
    for (let at = 0; at < this.length; at += step)
      V.widest(d => writeTokens(d, w, codes, this.tokens.subarray(at, Math.min(at + step, this.length))));
    w.finish();
    this.tokens = new Uint32Array(0);
  }

  private optimal(from: u8, to: u16): Spec {
    const frequencies = new Float64Array(to - from);
    for (let i = 0; i < frequencies.length; i++) frequencies[i] = this.frequencies[from + i];
    return Spec.optimal(frequencies);
  }

  writeAcScan(out: Output, id: u8, ss: u8, se: u8, ahAl: u8): void {
    this.closeEobRun();
    const spec = this.optimal(0, NO_SYMBOL), number = id === 1 ? 0 : 1;
    writeHuffmanTable(out, AC_CLASS + number, spec);
    writeScanHeader(out, [id, number], ss, se, ahAl);
    this.write(out, [spec]);
  }

  writeFirstDcScan(out: Output): void {
    const specs = [this.optimal(0, CHROMA_DC), this.optimal(CHROMA_DC, 256)];
    writeHuffmanTable(out, 0, specs[0]);
    writeHuffmanTable(out, 1, specs[1]);
    writeScanHeader(out, [1, 0x00, 2, 0x10, 3, 0x10], 0, 0, 0x01);
    this.write(out, specs);
  }
}

export function writeScans(out: Output, strips: Strips): void {
  V.widest(d => writeWith(d, out, strips));
}

function writeWith<W extends Width>(d: Cpu<W>, out: Output, strips: Strips): void {
  const dcFirst = new Tokens(), dcRefine = new Tokens(), yLow = new Tokens(), yHigh = new Tokens(), ySecond = new Tokens();
  const yRefine = new Tokens(), firsts = [new Tokens(), new Tokens()], refinements = [new Tokens(), new Tokens()];
  const { mcus, lumaBlocks } = strips;
  const blocks = new Int16Array(64 * BATCH), masks = new BigUint64Array(4 * BATCH);
  const dc = new Int16Array(6 * mcus.wide), predictions = new Int16Array(3);
  for (let mcuRow = 0; mcuRow < mcus.high; mcuRow++) {
    strips.convert(mcuRow);
    const rows = Math.min(lumaBlocks.high - 2 * mcuRow, 2);
    for (let row = 0; row < rows; row++) {
      for (let x = 0; x < lumaBlocks.wide; x += BATCH) {
        const count = Math.min(BATCH, lumaBlocks.wide - x);
        strips.transform(0, x, row, count, blocks, masks, true);
        for (const scan of [yLow, yHigh, ySecond, yRefine]) scan.makeRoom(count * MOST_TOKENS_IN_BLOCK);
        for (let i = 0; i < count; i++) {
          const block = blockAt(blocks, i), bit1 = masks[4 * i + 1], higher = masks[4 * i + 2], negative = masks[4 * i + 3];
          yLow.addFirst(d, block, higher, 1, 5, 2);
          yHigh.addFirst(d, block, higher, 6, 63, 2);
          ySecond.addRefinement(d, higher, bit1, negative);
          yRefine.addRefinement(d, higher | bit1, masks[4 * i], negative);
          // A block that pads repeats the DC of the one before it.
          dc.fill(block[0], 6 * ((x + i) >>> 1) + 2 * row + (i & 1), 6 * ((x + i) >>> 1) + 2 * row + 2);
        }
      }
    }
    for (const c of [0, 1] as const) {
      for (let x = 0; x < mcus.wide; x += BATCH) {
        const count = Math.min(BATCH, mcus.wide - x);
        strips.transform(1 + c, x, 0, count, blocks, masks, true);
        firsts[c].makeRoom(count * MOST_TOKENS_IN_BLOCK);
        refinements[c].makeRoom(count * MOST_TOKENS_IN_BLOCK);
        for (let i = 0; i < count; i++) {
          const known = masks[4 * i + 2] | masks[4 * i + 1];
          firsts[c].addFirst(d, blockAt(blocks, i), known, 1, 63, 1);
          refinements[c].addRefinement(d, known, masks[4 * i], masks[4 * i + 3]);
          dc[6 * (x + i) + 4 + c] = blocks[64 * i];
        }
      }
    }
    dcFirst.makeRoom(dc.length);
    dcRefine.makeRoom(mcus.wide);
    for (let at = 0; at < dc.length; at += 6) {
      if (rows === 1) dc.fill(dc[at + 1], at + 2, at + 4);
      let lowBits: u8 = 0;
      for (let i = 0; i < 6; i++) {
        const component = Math.max(i - 3, 0), difference = (dc[at + i] >> 1) - predictions[component], size = sizeOf(difference);
        dcFirst.push(size + (component === 0 ? 0 : CHROMA_DC), size, extraBits(difference, size));
        predictions[component] = dc[at + i] >> 1;
        lowBits = (lowBits << 1) | (dc[at + i] & 1);
      }
      dcRefine.push(NO_SYMBOL, 6, lowBits);
    }
  }
  dcFirst.writeFirstDcScan(out);
  yLow.writeAcScan(out, 1, 1, 5, 0x02);
  firsts[1].writeAcScan(out, 3, 1, 63, 0x01);
  firsts[0].writeAcScan(out, 2, 1, 63, 0x01);
  yHigh.writeAcScan(out, 1, 6, 63, 0x02);
  ySecond.writeAcScan(out, 1, 1, 63, 0x21);
  writeScanHeader(out, [1, 0, 2, 0, 3, 0], 0, 0, 0x10);
  dcRefine.write(out, []);
  refinements[1].writeAcScan(out, 3, 1, 63, 0x10);
  refinements[0].writeAcScan(out, 2, 1, 63, 0x10);
  yRefine.writeAcScan(out, 1, 1, 63, 0x10);
}
