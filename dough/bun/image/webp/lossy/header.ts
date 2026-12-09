"use dough";
// The frame header, from webp/lossy/decoder/header.rs
import { load16, load32, u64 } from "dough";
import { fail } from "../../picture.ts";
import { BoolReader } from "./bools.ts";
import { pairsOf } from "./steps.ts";
import { AC_QUANTIZERS, DC_QUANTIZERS, DEFAULT_PROBABILITIES, UPDATE_PROBABILITIES } from "./tables.ts";

export const enum FilterType {
  None,
  Simple,
  Normal,
}

function partitionsOf(bytes: Lasting<Uint8Array>, count: u8): BoolReader[] {
  const all: BoolReader[] = [];
  let at = 3 * (count - 1);
  if (at > bytes.length) fail();
  for (let i = 0; i < count - 1; i++) {
    const end = at + load16(bytes, 3 * i) + 65536 * bytes[3 * i + 2];
    if (end > bytes.length) fail();
    all.push(new BoolReader(bytes.subarray(at, end)));
    at = end;
  }
  if (at === bytes.length) fail();
  all.push(new BoolReader(bytes.subarray(at)));
  return all;
}

export class Parameters {
  /** Where those of the macroblocks begin */
  readonly modes: BoolReader;
  readonly partitions: BoolReader[];
  readonly filterType: FilterType;
  readonly hasSegmentMap: boolean;
  readonly segmentProbabilities: Inline<Uint8Array, 4> = new Uint8Array(4);
  /** -1 if macroblocks do not say whether they have coefficients */
  readonly skipProbability: Int<-1, 255>;
  /** For each segment eight: by type of block for the first row of a block, and for the others */
  readonly quantizers: Inline<BigUint64Array, 32> = new BigUint64Array(32);
  /**
   * For each segment, predicted as a whole and by subblocks. From the lowest byte: the limit at the edge, the interior limit, the threshold
   * of high variance, and whether the inner edges are filtered.
   */
  readonly strengths: Inline<Uint32Array, 8> = new Uint32Array(8);
  readonly pairs: Lasting<Uint8Array>;

  constructor(bytes: Lasting<Uint8Array>, macroblocks: int) {
    const length = (load32(bytes, 0) & 0xffffff) >> 5, values: Inline<Int16Array, 8> = new Int16Array(8);
    // The modes of a macroblock take more than 3 bits.
    if (10 + length > bytes.length || 8 * length < 3 * macroblocks) fail();
    const r = new BoolReader(bytes.subarray(10, 10 + length));
    r.unsigned(2);
    const hasSegments = r.flag(), hasMap = hasSegments && r.flag();
    const hasValues = hasSegments && r.flag(), isRelative = hasValues && !r.flag();
    for (let i = 0; i < 8 && hasValues; i++) values[i] = r.optional(i < 4 ? 7 : 6);
    for (let i = 0; i < 3 && hasMap; i++) this.segmentProbabilities[i] = r.flag() ? r.unsigned(8) : 255;
    const isSimple = r.flag(), level = r.unsigned(6), sharpness = r.unsigned(3), hasDeltas = r.flag() && r.flag();
    const some = (count: u8, bits: Int<0, 8>): int[] => new Array<int>(count).fill(0).map<int>(() => r.optional(bits));
    const deltas = hasDeltas ? some(8, 6) : [0, 0, 0, 0, 0];
    this.partitions = partitionsOf(bytes.subarray(10 + length), 1 << (r.unsigned(2) & 3));
    const base = r.unsigned(7), [lumaDc, y2Dc, y2Ac, chromaDc, chromaAc] = some(5, 4), dcs = DC_QUANTIZERS, acs = AC_QUANTIZERS;
    for (let s = 0; s < 4; s++) {
      const adjusted = (value: u8, at: u8): int => (!hasSegments ? value : values[at + s] + (isRelative ? value : 0));
      const place = (delta: int): u8 => Math.max(0, Math.min(adjusted(base, 0) + delta, 127));
      const y2 = Math.max(Math.trunc((acs[place(y2Ac)] * 155) / 100), 8), luma = dcs[place(lumaDc)], ac = acs[place(0)];
      const all = [1, ac, 2 * dcs[place(y2Dc)], y2, Math.min(dcs[place(chromaDc)], 132), acs[place(chromaAc)], luma, ac];
      for (let i = 0; i < 8; i++) this.quantizers[8 * s + i] = u64(all[i] & 511) + u64(all[i | 1] & 511) * 0x1000100010000n;
      for (let inner = 0; inner < 2; inner++) {
        const l = Math.max(0, Math.min(adjusted(level, 4) + deltas[0] + inner * deltas[4], 63));
        const interior = Math.max(sharpness === 0 ? l : Math.min(l >> (sharpness > 4 ? 2 : 1), 9 - sharpness), 1);
        const threshold = l >= 40 ? 2 : l >= 15 ? 1 : 0;
        if (l > 0) this.strengths[2 * s + inner] = (2 * l + interior) | (interior << 8) | (threshold << 16) | (inner << 24);
      }
    }
    r.flag();
    const updates = UPDATE_PROBABILITIES, byBand = new Uint8Array(updates.length + 5);
    byBand.set(DEFAULT_PROBABILITIES);
    for (let i = 0; i < updates.length; i++) if (r.read(updates[i]) === 1) byBand[i] = r.unsigned(8);
    this.pairs = pairsOf(byBand);
    this.skipProbability = r.flag() ? r.unsigned(8) : -1;
    if (r.isPastEnd) fail();
    this.modes = r;
    this.hasSegmentMap = hasMap;
    this.filterType = level === 0 ? FilterType.None : isSimple ? FilterType.Simple : FilterType.Normal;
  }
}
