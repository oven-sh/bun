"use dough";
"use on demand";
// Progressive scans with Huffman coding, from jpeg/progressive.rs
import * as V from "dough";
import { ctz64, either64, int, popcount64, rotl64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { fail } from "../picture.ts";
import { Kind } from "./header.ts";
import type { Scan, Segments } from "./header.ts";
import { Alphabet, DecodeTable, decodeTables, extend, lengthOf, maskOf, QUICK_CODES_IN_REFILL, Run, runOf } from "./huffman.ts";
import { bitsAt, blockAt, Input, placeOf, withoutLowest } from "./input.ts";
import { Entropy, Slot } from "./scan.ts";

const ALL = 0xffffffffffffffffn;
/** After a code of 16 bits, a sign and these, enough are left to look up the next code. */
const MOST_BITS_AFTER_CODE = 30;

/** By lane: its number, the same from the top, and for the bytes of a block the position in zigzag order */
const LANES: Inline<Uint8Array, 256> = new Uint8Array(256);
for (let k = 0; k < 64; k++) {
  [LANES[k], LANES[64 + k]] = [k, 63 - k];
  LANES[128 + 2 * placeOf(k)] = LANES[129 + 2 * placeOf(k)] = k;
}

/** The first of `corrections` is at the top. What is `fresh` has been zero. */
function refine(d: Cpu<512, "avx512">, block: Int16Array, bit: u16, known: u64, corrections: u64, fresh: u64, negative: u64): void {
  "use inline";
  const one = V.splat8(d, 1), spread = V.and(V.multiShift(d, V.splat64(d, corrections), V.load(d, LANES, 64)), one);
  const todo = V.chooseBits(d, negative, V.splat8(d, 0x81), V.chooseBits(d, fresh, one, V.expand(d, spread, known)));
  for (const half of [0, 32] as const) {
    const it = V.as16(V.permute8(d, todo, V.load(d, LANES, 128 + 2 * half))), old = V.load(d, block, half);
    const more = V.andNot(V.mul(V.and(it, V.splat16(d, 1)), V.splat16(d, bit)), old), sign = V.shrSigned(V.or(old, it), 15);
    V.store(block, half, V.add(old, V.sub(V.xor(more, sign), sign)));
  }
}

export function band(first: Int<0, 63>, last: Int<0, 63>): u64 {
  return wrapU64(ALL << u64(first)) & (ALL >> u64(63 - last));
}

export function bitOf(k: int): u64 {
  "use inline";
  return wrapU64(1n << u64(Math.min(k, 63) & 63));
}

export function tablesFor(scan: Scan, segments: Segments): DecodeTable[] {
  if (scan.kind === Kind.DcRefine) return [];
  if (scan.kind === Kind.DcFirst) return decodeTables(scan.components.map<u8>(c => c.dcTable), segments.dc, Alphabet.Dc);
  const numbers = scan.components.map<u8>(c => c.acTable);
  return scan.kind === Kind.AcFirst
    ? decodeTables(numbers, segments.ac, Alphabet.AcFirst, scan.al)
    : decodeTables(numbers, segments.ac, Alphabet.AcRefine);
}

export class Progressive extends Entropy {
  private readonly predictions: Inline<Int32Array, 4> = new Int32Array(4);
  /** How many more blocks the last EOBn ends */
  private eobRun: u32 = 0;
  private readonly zerosAt: Inline<Uint8Array, 64> = new Uint8Array(64);

  constructor(
    private readonly input: Input,
    private readonly tables: DecodeTable[],
    private readonly scan: Scan,
    /** For each block: bit `k` is set if AC coefficient `k` is not zero. */
    private readonly nonzero: Lasting<BigUint64Array>,
  ) {
    super();
    input.startData(0);
  }

  /** Like the other three, it returns how many MCUs have begun with data left. */
  private dcFirst<W extends Width>(d: Cpu<W>, blocks: Int16Array, slots: Slot[], from: u32, to: u32): int {
    const { data, end } = this.input;
    let { buffer, position } = this.input;
    let mcu = from;
    for (; mcu < to && position <= end; mcu++) {
      for (const slot of slots) {
        buffer = bitsAt(data, end, position);
        const code = this.tables[slot.component].find(buffer);
        buffer = rotl64(buffer, lengthOf(code));
        position = (position + lengthOf(code)) >>> 0;
        const prediction = this.predictions[slot.component] + extend(int(buffer & 0xffffn), maskOf(code));
        if ((prediction | 0) !== prediction) fail();
        this.predictions[slot.component] = prediction;
        blocks[slot.index(mcu) * 64] = prediction << this.scan.al;
      }
    }
    this.input.buffer = buffer;
    this.input.position = position;
    return mcu - from;
  }

  private dcRefine(blocks: Int16Array, slots: Slot[], from: u32, to: u32): int {
    const { data, end } = this.input;
    let position = this.input.position;
    let mcu = from;
    for (; mcu < to && position <= end; mcu++) {
      let buffer = bitsAt(data, end, position);
      for (const slot of slots) blocks[slot.index(mcu) * 64] |= int((buffer = rotl64(buffer, 1)) & 1n) << this.scan.al;
      position = (position + slots.length) >>> 0;
    }
    this.input.position = position;
    return mcu - from;
  }

  private acFirst<W extends Width>(d: Cpu<W>, blocks: Int16Array, from: int, to: int): int {
    const table = this.tables[0], quick = table.quick;
    const { ss: first, se: last, al: shift } = this.scan;
    const { data, end } = this.input;
    let { buffer, position } = this.input;
    let at = from;
    while (at < to && position <= end) {
      if (this.eobRun !== 0) {
        const skipped = Math.min(this.eobRun, to - at);
        this.eobRun -= skipped;
        at += skipped;
        continue;
      }
      const block = blockAt(blocks, at);
      let found = this.nonzero[at];
      for (let k: u16 = first, left = 0; k <= last; ) {
        let code = quick[int(buffer >> 54n)];
        if (left === 0 || code === 0) {
          buffer = bitsAt(data, end, position);
          left = code === 0 ? 1 : QUICK_CODES_IN_REFILL;
          code ||= table.codes.search(buffer);
        }
        left--;
        buffer = rotl64(buffer, lengthOf(code));
        position = (position + lengthOf(code)) >>> 0;
        const taken = int(buffer & 0xffffn), run = runOf(code);
        if (run === Run.OfEob) {
          this.eobRun = maskOf(code) + (taken & maskOf(code));
          break;
        }
        if (run === Run.OfZrl) {
          k += 16;
          left = 0;
          continue;
        }
        k += run;
        const value = (extend(taken, maskOf(code)) << shift) & 0xffff;
        block[placeOf(k)] = value;
        found = value !== 0 ? found | bitOf(k) : found & (bitOf(k) ^ ALL);
        k++;
      }
      this.nonzero[at++] = found;
    }
    this.input.buffer = buffer;
    this.input.position = position;
    return at - from;
  }

  private acRefine<W extends Width>(d: Cpu<W>, blocks: Int16Array, from: int, to: int): int {
    const table = this.tables[0], zerosAt = this.zerosAt, wide = V.withAvx512(d) === null ? null : V.simd512();
    const first = this.scan.ss & 63, last = this.scan.se & 63, within = band(first, last), bit = 1 << this.scan.al;
    const { data, end } = this.input;
    let { buffer, position } = this.input;
    let eobRun = this.eobRun, begun = 0;
    for (let at = from; at < to; at++) {
      let found = this.nonzero[at];
      const known = found & within;
      if (eobRun !== 0 && known === 0n) {
        eobRun--;
        if (position <= end) begun++;
        continue;
      }
      if (position > end) break;
      begun++;
      const block = blockAt(blocks, at);
      let corrections = 0n;
      const takeCorrections = (wanted: int): void => {
        let count = wanted & 63;
        for (; count > MOST_BITS_AFTER_CODE; count -= 16) {
          corrections = wrapU64(corrections << 16n) | (buffer >> 48n);
          position = (position + 16) >>> 0;
          buffer = bitsAt(data, end, position);
        }
        corrections = wrapU64(corrections << u64(count)) | ((buffer >> 1n) >> u64(63 - count));
        buffer = rotl64(buffer, count);
        position = (position + count) >>> 0;
      };
      let zeros = within & (known ^ ALL), next: Int<0, 64> = first, pastTheBand = 0, nth = 0, fresh = 0n, negative = 0n;
      const many = popcount64(zeros);
      if (wide !== null && eobRun === 0) V.store(zerosAt, 0, V.compress(wide, V.load(wide, LANES, 0), zeros));
      while (eobRun === 0 && next <= last) {
        buffer = bitsAt(data, end, position);
        const code = table.find(buffer);
        buffer = rotl64(buffer, lengthOf(code));
        position = (position + lengthOf(code)) >>> 0;
        const taken = int(buffer & 0xffffn), run = runOf(code);
        if (run === Run.OfEob) {
          eobRun = maskOf(code) + (taken & maskOf(code)) + 1;
          break;
        }
        if (wide === null) zeros = withoutLowest(zeros, run);
        nth += run;
        const value = 2 * bit * (taken & 1) - bit;
        if (nth >= many) {
          pastTheBand = maskOf(code) !== 0 ? value : 0;
          break;
        }
        const k = (wide === null ? ctz64(zeros) : zerosAt[nth & 63]) & 63, isNew = either64(maskOf(code) !== 0, bitOf(k), 0n);
        takeCorrections(k - next - run);
        fresh |= isNew;
        if (wide !== null) negative |= either64((taken & 1) === 0, isNew, 0n);
        else if (isNew !== 0n) block[placeOf(k)] = value;
        zeros &= wrapU64(zeros - 1n);
        nth++;
        next = k + 1;
      }
      buffer = bitsAt(data, end, position);
      takeCorrections(next === 64 ? 0 : popcount64(known >> u64(next)));
      if (eobRun > 0) eobRun--;
      corrections = wrapU64(corrections << u64((64 - popcount64(known)) & 63));
      found |= fresh;
      if (wide !== null && (corrections | fresh) !== 0n) refine(wide, block, bit & 0xffff, known, corrections, fresh, negative);
      for (let left = known; wide === null && corrections !== 0n; left &= wrapU64(left - 1n), corrections = wrapU64(corrections << 1n)) {
        const place = placeOf(ctz64(left)), coefficient = block[place];
        const more = (0 - int(corrections >> 63n)) & bit & ~coefficient, sign = coefficient >> 15;
        block[place] = coefficient + ((more ^ sign) - sign);
      }
      if (pastTheBand !== 0) {
        block[placeOf(last + 1)] = pastTheBand;
        found |= bitOf(last + 1);
      }
      this.nonzero[at] = found;
    }
    this.input.buffer = buffer;
    this.input.position = position;
    this.eobRun = eobRun;
    return begun;
  }

  protected decode(blocks: Int16Array, slots: Slot[], from: u32, to: u32): boolean {
    const kind = this.scan.kind, start = slots[0].start;
    if (kind === Kind.DcFirst) return V.widest(d => this.dcFirst(d, blocks, slots, from, to)) > 1;
    if (kind === Kind.DcRefine) return this.dcRefine(blocks, slots, from, to) > 1;
    if (kind === Kind.AcFirst) return V.widest(d => this.acFirst(d, blocks, start + from, start + to)) > 1;
    return V.widest(d => this.acRefine(d, blocks, start + from, start + to)) > 1;
  }

  protected restart(number: u8): void {
    this.input.restart(number);
    this.predictions.fill(0);
    this.eobRun = 0;
  }

  hasData(): boolean {
    return this.input.hasData;
  }

  isOver(): boolean {
    return this.input.isOver;
  }
}
