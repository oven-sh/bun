"use dough";
"use on demand";
// Scans with arithmetic coding, from jpeg/arithmetic.rs
import { clz64, ctz64, u64, wrapU64 } from "dough";
import { ARITHMETIC_TABLES, Kind } from "./header.ts";
import type { Scan, Segments } from "./header.ts";
import { bitsAt, blockAt, Input, placeOf } from "./input.ts";
import { band, bitOf } from "./progressive.ts";
import { Entropy, Slot } from "./scan.ts";

/** `Qe`, `Next_Index_MPS`, and `Switch_MPS` above `Next_Index_LPS`. The last stays at even odds. */
const STATES: Inline<Uint32Array, 128> = new Uint32Array([
  0x5a1d0181, 0x2586020e, 0x11140310, 0x80b0412, 0x3d80514, 0x1da0617, 0xe50719, 0x6f081c, 0x36091e, 0x1a0a21, 0xd0b23, 0x60c09,
  0x30d0a, 0x10d0c, 0x5a7f0f8f, 0x3f251024, 0x2cf21126, 0x207c1227, 0x17b91328, 0x1182142a, 0xcef152b, 0x9a1162d, 0x72f172e, 0x55c1830,
  0x4061931, 0x3031a33, 0x2401b34, 0x1b11c36, 0x1441d38, 0xf51e39, 0xb71f3b, 0x8a203c, 0x68213e, 0x4e223f, 0x3b2320, 0x2c0921,
  0x5ae125a5, 0x484c2640, 0x3a0d2741, 0x2ef12843, 0x261f2944, 0x1f332a45, 0x19a82b46, 0x15182c48, 0x11772d49, 0xe742e4a, 0xbfb2f4b,
  0x9f8304d, 0x861314e, 0x706324f, 0x5cd3330, 0x4de3432, 0x40f3532, 0x3633633, 0x2d43734, 0x25c3835, 0x1f83936, 0x1a43a37, 0x1603b38,
  0x1253c39, 0xf63d3a, 0xcb3e3b, 0xab3f3d, 0x8f203d, 0x5b1241c1, 0x4d044250, 0x412c4351, 0x37d84452, 0x2fe84553, 0x293c4654, 0x23794756,
  0x1edf4857, 0x1aa94957, 0x174e4a48, 0x14244b48, 0x119c4c4a, 0xf6b4d4a, 0xd514e4b, 0xbb64f4d, 0xa40304d, 0x583251d0, 0x4d1c5258,
  0x438e5359, 0x3bdd545a, 0x34ee555b, 0x2eae565c, 0x299a575d, 0x25164756, 0x557059d8, 0x4ca95a5f, 0x44d95b60, 0x3e225c61, 0x38245d63,
  0x32b45e63, 0x2e17565d, 0x56a860df, 0x4f466165, 0x47e56266, 0x41cf6367, 0x3c3d6468, 0x375e5d63, 0x52316669, 0x4c0f676a, 0x4639686b,
  0x415e6367, 0x56276ae9, 0x50e76b6c, 0x4b85676d, 0x55976d6e, 0x504f6b6f, 0x5a106fee, 0x55226d70, 0x59eb6ff0, 0x5a1d7171, 0, 0, 0, 0, 0,
  0, 0, 0, 0, 0, 0, 0, 0, 0,
]);
/** Where the bins are */
const enum Bin {
  XToM = 14,
  DcX1 = 20,
  AcX2UpToKx = 189,
  AcX2AboveKx = 217,
  Ac = 1024,
  EvenOdds = 5120,
}
const INVALID = -1;

export class Arithmetic extends Entropy {
  private readonly input: Input;
  /** The MPS in the top bit, and an index into `STATES` below. 64 for each DC table, then 256 for each AC table. */
  private readonly bins: Lasting<Uint8Array> = new Uint8Array(8192);
  private readonly values: Inline<Int16Array, 4> = new Int16Array(4);
  private readonly contexts: Inline<Uint8Array, 4> = new Uint8Array(4);
  /** From an error to the next restart */
  private isLost = false;
  private size: u32 = 0;
  private code: u64 = 0n;
  private spareBits: Int<0, 63> = 0;

  constructor(
    private readonly segments: Segments,
    private readonly scan: Scan,
    private readonly nonzero: Lasting<BigUint64Array>,
  ) {
    super();
    this.input = segments.input;
    this.bins[Bin.EvenOdds] = 113;
    this.input.startData(0);
    this.start();
  }

  private start(): void {
    this.input.position = 0;
    this.size = 0x10000;
    this.code = this.take32();
    this.spareBits = 16;
    this.isLost = false;
  }

  private take32(): u64 {
    const { data, end, position } = this.input;
    this.input.position = Math.min(position, end) + 32;
    return bitsAt(data, end, position) >> 32n;
  }

  private decide(at: int): boolean {
    const bin = this.bins[at & 8191], entry = STATES[bin & 127];
    const qe = entry >>> 16, mps = bin & 128, size = (this.size - qe) >>> 0;
    const lower = wrapU64(u64(size) << u64(this.spareBits)), isUpper = this.code >= lower;
    this.size = size;
    if (!isUpper && size >= 0x8000) return mps !== 0;
    const isLps = isUpper !== size < qe, kept = isUpper ? qe : size, shift = (Math.clz32(kept) - 16) & 31;
    if (isUpper) this.code -= lower;
    this.bins[at & 8191] = mps ^ (isLps ? entry : entry >> 8);
    this.size = (kept << shift) >>> 0;
    if (this.spareBits < shift) {
      this.code = wrapU64(this.code << 32n) | this.take32();
      this.spareBits += 32;
    }
    this.spareBits -= shift;
    return (mps !== 0) !== isLps;
  }

  /** The next coefficient that becomes nonzero, or 64 at the end of the block */
  private skipZeros(bins: u16, from: Int<1, 64>, last: Int<1, 63>): Int<-1, 64> {
    if (from > last || this.decide(bins + 3 * (from - 1))) return 64;
    for (let k = from; k <= last; k++) if (this.decide(bins + 3 * (k - 1) + 1)) return k;
    return INVALID;
  }

  /** How many times the bins from there on decide for a 1, unless it is `most` */
  private countOnes(at: u16, most: u8): Int<-1, 15> {
    for (let count = 0; count < most; count++) if (!this.decide(at + count)) return count;
    return INVALID;
  }

  /** `magnitude` is the top bit of the absolute value less one. */
  private value(bin: int, magnitude: u16, isNegative: boolean): i32 {
    let value = magnitude;
    for (let bit = magnitude >> 1; bit !== 0; bit >>= 1) if (this.decide(bin)) value |= bit;
    return isNegative ? -1 - value : value + 1;
  }

  private dc(component: Int<0, 3>): boolean {
    const table = this.scan.components[component].dcTable, bins = table * 64, context = bins + this.contexts[component];
    this.contexts[component] = 0;
    if (!this.decide(context)) return true;
    const sign = this.decide(context + 1) ? 1 : 0;
    let at = context + 2 + sign, magnitude: u16 = 0;
    if (this.decide(at)) {
      const count = this.countOnes(bins + Bin.DcX1, 15);
      if (count < 0) return false;
      at = bins + Bin.DcX1 + count;
      magnitude = 1 << count;
    }
    const bounds = this.segments.conditioning[table];
    if (magnitude >= (1 << (bounds & 15)) >> 1) this.contexts[component] = (magnitude > (1 << (bounds >> 4)) >> 1 ? 12 : 4) + 4 * sign;
    this.values[component] += this.value(at + Bin.XToM, magnitude, sign !== 0);
    return true;
  }

  private ac(block: Int16Array, index: int, table: Int<0, 15>, first: Int<1, 63>, last: Int<1, 63>, shift: Int<0, 15>): boolean {
    const bins = Bin.Ac + table * 256, kx = this.segments.conditioning[ARITHMETIC_TABLES + table];
    for (let k = this.skipZeros(bins, first, last); k < 64; k = this.skipZeros(bins, k + 1, last)) {
      if (k < 1) return false;
      const isNegative = this.decide(Bin.EvenOdds);
      let at = bins + 3 * (k - 1) + 2;
      let magnitude: u16 = this.decide(at) ? 1 : 0;
      if (magnitude !== 0 && this.decide(at)) {
        const from = bins + (k <= kx ? Bin.AcX2UpToKx : Bin.AcX2AboveKx), count = this.countOnes(from, 14);
        if (count < 0) return false;
        at = from + count;
        magnitude = 2 << count;
      }
      const value = (this.value(at + Bin.XToM, magnitude, isNegative) << shift) & 0xffff;
      block[placeOf(k)] = value;
      if (index < this.nonzero.length) this.nonzero[index] = (this.nonzero[index] | bitOf(k)) ^ (value === 0 ? bitOf(k) : 0n);
    }
    return true;
  }

  private acRefine(block: Int16Array, index: int, table: Int<0, 15>, first: Int<1, 63>, last: Int<1, 63>): boolean {
    const bins = Bin.Ac + table * 256, bit = 1 << this.scan.al;
    const known = this.nonzero[index] & band(0, last), lastKnown = 63 - clz64(known | 1n);
    let k: Int<-1, 64> = first, ones = 0n;
    for (; k <= lastKnown; k++) {
      const isKnown = (known & bitOf(k)) !== 0n;
      if (!this.decide(bins + 3 * (k - 1) + (isKnown ? 2 : 1))) continue;
      ones |= bitOf(k);
      if (!isKnown) block[placeOf(k)] = this.decide(Bin.EvenOdds) ? 0 - bit : bit;
    }
    this.nonzero[index] |= ones;
    for (let left = ones & known; left !== 0n; left &= left - 1n)
      block[placeOf(ctz64(left))] += block[placeOf(ctz64(left))] < 0 ? 0 - bit : bit;
    for (k = this.skipZeros(bins, k, last); k < 64; k = this.skipZeros(bins, k + 1, last)) {
      if (k < 1) return false;
      block[placeOf(k)] = this.decide(Bin.EvenOdds) ? 0 - bit : bit;
      this.nonzero[index] |= bitOf(k);
    }
    return true;
  }

  private decodeBlock(block: Int16Array, index: int, component: Int<0, 3>): boolean {
    const { kind, ss, se, al } = this.scan, table = this.scan.components[component].acTable;
    if (kind === Kind.AcFirst) return this.ac(block, index, table, ss, se, al);
    if (kind === Kind.AcRefine) return this.acRefine(block, index, table, ss, se);
    if (kind === Kind.DcRefine) return (block[0] |= this.decide(Bin.EvenOdds) ? 1 << al : 0), true;
    if (!this.dc(component)) return false;
    block[0] = this.values[component] << (kind === Kind.Whole ? 0 : al);
    return kind === Kind.DcFirst || this.ac(block, index, table, 1, 63, 0);
  }

  protected decode(blocks: Int16Array, slots: Slot[], from: u32, to: u32): boolean {
    for (let mcu = from; mcu < to; mcu++)
      for (const slot of slots) this.isLost ||= !this.decodeBlock(blockAt(blocks, slot.index(mcu)), slot.index(mcu), slot.component);
    return true;
  }

  protected restart(number: u8): void {
    const kind = this.scan.kind;
    this.input.restart(number);
    for (const { dcTable, acTable } of this.scan.components) {
      if (kind === Kind.Whole || kind === Kind.DcFirst) this.bins.fill(0, dcTable * 64, dcTable * 64 + 64);
      if (kind !== Kind.DcFirst && kind !== Kind.DcRefine) this.bins.fill(0, Bin.Ac + acTable * 256, Bin.Ac + acTable * 256 + 256);
    }
    this.values.fill(0);
    this.contexts.fill(0);
    this.start();
  }

  hasData(): boolean {
    return !this.isLost;
  }

  isOver(): boolean {
    return false;
  }
}
