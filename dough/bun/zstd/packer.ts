"use dough";
"use on demand";
// Blocks
import { add, and, check, eq, gt, isZero, load, mul, splat32, widenLow16, widenLow8, widest } from "dough";
import type { Cpu } from "dough";
import { Bits } from "../lz/bits.ts";
import { Effort } from "../lz/habits.ts";
import { total } from "../lz/lengths.ts";
import type { Output } from "../lz/output.ts";
import { frequencies, Packer } from "../lz/packer.ts";
import type { Count, Frequencies, Place, Progress } from "../lz/packer.ts";
import { LITERALS } from "../lz/picking.ts";
import { newWork, WORK } from "../lz/work.ts";
import { FRONT } from "../lz/finder.ts";
import { Way } from "../lz/thorough.ts";
import { guess, tariff } from "./tariff.ts";
import { Encoding } from "./format.ts";
import { ALL, count, extraBitsOfMatch, gather, TABLES } from "./gathering.ts";
import { codedHeader, makeCode, noteLengths, plainHeader, putCoded, putPlain } from "./literals-writing.ts";
import { chooseTables, prepareTables, putSequences, Tables } from "./sequences-writing.ts";

let work: Uint8Array = new Uint8Array(0);

/** How many bits the literals take with a code that has these lengths, or -1 if it lacks one */
function bitsWith<W extends Width>(d: Cpu<W>, lengths: Uint8Array): int {
  check(lengths.length >= 320);
  let sum = splat32(d, 0),
    missing = sum;
  for (let i = 0; i < 256; i += d.bytes >> 2) {
    const some = load(d, frequencies, i),
      there = widenLow16(widenLow8(load(d, lengths, i)));
    sum = add(sum, mul(some, there));
    missing = add(missing, and(gt(some, splat32(d, 0)), eq(there, splat32(d, 0))));
  }
  return isZero(missing) ? total(d, sum) : -1;
}

export class ZstdPacker extends Packer {
  codesLiterals = true;
  private readonly tables = new Tables();
  private readonly lengths: Inline<Uint8Array, 320> = new Uint8Array(320);
  private hasBlocks = false;

  constructor() {
    super([256, 320, 384, 448]);
  }

  reset(): void {
    super.reset();
    this.tables.logs.fill(0);
    this.lengths.fill(0);
    this.hasBlocks = false;
  }

  protected get work(): View<Uint8Array> {
    if (work.length === 0) prepareTables((work = newWork(ALL - WORK)));
    return work;
  }

  protected extraBitsOf(length: u16): u8 {
    return extraBitsOfMatch(length);
  }

  protected gather(bytes: Uint8Array, from: u16, to: u16, taken: Int<0, 8191>, extra: u32, before: Progress): Progress {
    check(work.length >= ALL);
    return widest(d =>
      gather(d, bytes, work, from, to, taken, extra, this.window.finder.matched, before, !this.habits.isText || this.effort >= Effort.Low),
    );
  }

  protected countMatches(from: Count, to: Count, into: Frequencies): void {
    check(work.length >= ALL);
    widest(d => count(d, work, from, to, into));
  }

  protected guess(into: Uint32Array, isText: boolean): void {
    guess(into, isText);
  }

  protected tariff(room: Uint8Array, counts: Uint32Array, prices: Frequencies): void {
    const { position, end, size } = this.window;
    tariff(room, counts, prices, Math.min(position - FRONT, size) >>> 0, Math.min(end - FRONT, size) >>> 0);
  }

  protected weigh(room: Uint8Array, from: Place, to: Place, isFirm: boolean, limit: Place, before: Progress): Int<0, 8191> {
    const { base, window } = this.window.finder;
    const way = new Way(from, to, isFirm, limit, before.run, before.repeats, base - FRONT, window, 0, 0, this.depth);
    return this.window.weigh(room, this.work, way, false);
  }

  putHeader(out: Output, at: int, type: Int<0, 2>, length: int, isLast: boolean): void {
    const header = (length << 3) | (type << 1) | (isLast ? 1 : 0);
    out.bytes[at] = header & 255;
    out.bytes[at + 1] = (header >> 8) & 255;
    out.bytes[at + 2] = (header >> 16) & 255;
  }

  /** Whether it has come out shorter */
  private compress<W extends Width>(d: Cpu<W>, out: Output, block: Progress, length: int, isExact: boolean, isLast: boolean): boolean {
    check(work.length >= ALL);
    const { literals: count, matches: sequences, extraBits } = block;
    const literals = work.subarray(LITERALS, LITERALS + count);
    const cells = work.subarray(TABLES);
    check(cells.length >= ALL - TABLES);
    const isRun = count > 1 && frequencies[literals[0]] === count;
    const around = 8 * (codedHeader(count) + (count < 256 ? 1 : 10) + (count >> 7) - plainHeader(count));
    const isWorthIt = this.codesLiterals && !isRun && count > 8;
    const repeated = isWorthIt ? bitsWith(d, this.lengths) : -1;
    const own = isWorthIt && count > 40 ? makeCode(d, frequencies.subarray(0, 256), cells) : -1;
    const coded = repeated >= 0 && (own < 0 || repeated <= own) ? repeated : own;
    const isCoded = coded >= 0 && coded + around < 8 * count;
    const size =
      ((isRun ? 8 : isCoded ? coded + around : 8 * count) + chooseTables(d, frequencies, sequences, this.tables) + extraBits) >> 3;
    if (size + 5 + (length >> 7) >= length) return false;
    out.makeRoom(size + (isExact ? size >> 3 : count + (count >> 1)) + 4 * sequences + 512);
    const bits = new Bits();
    bits.at = out.length + 3;
    if (isCoded && coded !== repeated) noteLengths(this.lengths);
    if (isCoded) putCoded(bits, out.bytes, literals, coded === repeated ? Encoding.Repeat : Encoding.Compressed, this.lengths, coded);
    if (isCoded && bits.at - out.length >= count) {
      bits.at = out.length + 3;
      this.lengths.fill(0);
    }
    if (bits.at === out.length + 3) putPlain(bits, out.bytes, literals, isRun ? Encoding.Rle : Encoding.Basic);
    putSequences(bits, out.bytes, work, frequencies, sequences, this.tables);
    if (bits.at - out.length - 3 >= length) {
      this.lengths.fill(0);
      this.tables.logs.fill(0);
      return false;
    }
    this.putHeader(out, out.length, 2, bits.at - out.length - 3, isLast);
    out.length = bits.at;
    return true;
  }

  protected write(out: Output, block: Progress, bytes: Uint8Array, isExact: boolean, isLast: boolean): boolean {
    const isOne = block.matches === 1 && block.literals <= 1 && block.run === 0 && block.repeats[0] === 1;
    const isRun = isOne && this.hasBlocks && bytes[0] === bytes[bytes.length - 1];
    this.hasBlocks = true;
    if (!isRun && widest(d => this.compress(d, out, block, bytes.length, isExact, isLast))) return true;
    out.makeRoom(bytes.length + 3);
    this.putHeader(out, out.length, isRun ? 1 : 0, bytes.length, isLast);
    out.length += 3;
    out.append(isRun ? bytes.subarray(0, 1) : bytes);
    return false;
  }
}
