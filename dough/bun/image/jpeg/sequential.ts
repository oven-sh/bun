"use dough";
"use on demand";
// Sequential scans with Huffman coding, from jpeg/sequential.rs
import * as V from "dough";
import { check, either, int, load64, rotl64, swap64, u64, wrapU64 } from "dough";
import type { Cpu } from "dough";
import { fail } from "../picture.ts";
import type { Scan, Segments } from "./header.ts";
import { Alphabet, Codes, extend, lengthOf, maskOf, Run, runOf, standardAc, standardDc } from "./huffman.ts";
import type { Code, Spec } from "./huffman.ts";
import { bitsAt, Input, placeOf } from "./input.ts";
import { Entropy, Slot } from "./scan.ts";

export const BATCH_ROOM = 256;
const QUICK_BITS = 9;
const QUICK = 512;
const MOST_QUICK_LENGTH = 16;
const LARGEST_QUICK_MASK = 4095;
const MOST_BITS_IN_BLOCK = 64 * 32;
/** Below this, making pairs costs more than they save. */
const LEAST_FOR_PAIRS = 2048;

/**
 * One code, or two codes of a block. A byte each for the length, with the highest bit if the block ends, how far the first moves on and
 * how far both do. From the middle on 16 bits each for the value of the first and the mask of the last.
 */
type Step = u64;
/** It looks like two codes that overrun any block. */
const NO_STEP = 0x414000n;
const ENDS = 0x80;
/** The last table is never filled. */
const STOP = 7 * QUICK;

function single(code: Code): Step {
  const run = runOf(code), advance = run === Run.OfEob ? 1 : run === Run.OfZrl ? 16 : run + 1;
  return u64(lengthOf(code) | (run === Run.OfEob ? ENDS : 0) | (advance << 8) | (advance << 16)) | (u64(maskOf(code)) << 48n);
}

function followedBy(first: Step, value: int, second: Step): Step {
  return (second & 0xffff000000ff00ffn) + (first & 0xffffffn) + (u64(value & 0xffff) << 32n);
}

function find(specs: (Spec | null)[], number: u8, standard: (number: int) => Spec): Spec {
  return specs.at(number) ?? (number < 2 ? standard(number) : fail());
}

/** `seconds` from `1 << n` on is by the `n` bits that a first code leaves. */
function fill(steps: BigUint64Array, codes: Codes, seconds: BigUint64Array): void {
  codes.forEachPrefix(QUICK_BITS, (code, from, to) => {
    const length = lengthOf(code), first = single(code);
    if (length > MOST_QUICK_LENGTH || maskOf(code) > LARGEST_QUICK_MASK) return;
    steps.fill(first, from, to);
    if (seconds.length === 0 || length >= QUICK_BITS || runOf(code) === Run.OfEob) return;
    const count = 1 << (QUICK_BITS - length);
    for (let at = from; at < to; at++) {
      const second = seconds[count + ((at - from) & (count - 1))];
      if (second !== NO_STEP) steps[at] = followedBy(first, extend((at - from) >> (QUICK_BITS - length), maskOf(code)), second);
    }
  });
}

/** `EXTEND` of the bits under a mask, from the mask on */
const EXTENDED = new Uint16Array(8192);
for (let mask = 1; mask <= LARGEST_QUICK_MASK; mask = 2 * mask + 1)
  for (let bits = 0; bits <= mask; bits++) EXTENDED[mask + bits] = extend(bits, mask) & 0xffff;

/** For each byte of a block, where it is in zigzag order */
const FROM_ZIGZAG = new Uint8Array(128);
for (let i = 0; i < 128; i++) FROM_ZIGZAG[2 * placeOf(i >> 1) + (i & 1)] = i;

/** The blocks that there is no data for stay as they are. */
export class Sequential extends Entropy {
  private readonly input: Input;
  private readonly restarts: boolean;
  /** DC and AC by turns */
  private readonly codes: Codes[] = [];
  /** The parts of the steps */
  private readonly lengths: Inline<Uint8Array, 4096> = new Uint8Array(4096);
  private readonly firsts: Inline<Uint8Array, 4096> = new Uint8Array(4096);
  private readonly boths: Inline<Uint8Array, 4096> = new Uint8Array(4096);
  private readonly values: Inline<Uint16Array, 4096> = new Uint16Array(4096);
  private readonly masks: Inline<Uint16Array, 4096> = new Uint16Array(4096);
  /** For each block of a batch in the order of the data */
  private readonly tableOf: Inline<Uint16Array, 256> = new Uint16Array(BATCH_ROOM);
  private readonly blockOf: Inline<Uint8Array, 256> = new Uint8Array(BATCH_ROOM);
  private readonly componentOf: Inline<Uint8Array, 256> = new Uint8Array(BATCH_ROOM);
  private readonly predictions: Inline<Int16Array, 4> = new Int16Array(4);
  /** The blocks in that order, after an unused one. Until one is decoded it is zero, but that it begins with the place of its table. */
  private readonly decoded: Lasting<Uint16Array> = new Uint16Array(64 * BATCH_ROOM + 256);

  constructor(segments: Segments, scan: Scan, slots: Slot[], batchLength: u32) {
    super();
    this.input = segments.input;
    this.restarts = segments.restartInterval !== 0;
    this.firsts.fill(0x40);
    this.boths.fill(0x41);
    const tables: u16[] = [];
    for (const [i, { dcTable, acTable }] of scan.components.entries()) {
      const same = scan.components.findIndex(c => c.dcTable === dcTable && c.acTable === acTable);
      tables.push(same < i ? tables[same] : this.addTables(find(segments.dc, dcTable, standardDc), find(segments.ac, acTable, standardAc)));
    }
    for (let nth = 0; nth < batchLength; nth++) {
      const slot = slots[nth % slots.length];
      this.decoded[64 * nth + 64] = this.tableOf[nth] = tables[slot.component];
      this.blockOf[nth] = slot.index(Math.trunc(nth / slots.length));
      this.componentOf[nth] = slot.component;
    }
    this.input.startData(0);
  }

  private addTables(dcSpec: Spec, acSpec: Spec): u16 {
    const at = this.codes.length * QUICK;
    const dc = new Codes(dcSpec, Alphabet.Dc), ac = new Codes(acSpec, Alphabet.Ac);
    const seconds = new BigUint64Array(this.input.left >= LEAST_FOR_PAIRS ? QUICK : 0).fill(NO_STEP);
    for (let left = 1; left < QUICK_BITS && seconds.length > 0; left++) {
      ac.forEachPrefix(left, (code, from, to) => {
        if (QUICK_BITS - left + lengthOf(code) <= MOST_QUICK_LENGTH && maskOf(code) <= LARGEST_QUICK_MASK)
          seconds.fill(single(code), (1 << left) + from, (1 << left) + to);
      });
    }
    const steps = new BigUint64Array(2 * QUICK).fill(NO_STEP);
    fill(steps.subarray(0, QUICK), dc, seconds);
    if (at + QUICK < STOP) fill(steps.subarray(QUICK), ac, seconds);
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i], to = (at + i) & 4095;
      this.lengths[to] = int(step & 255n);
      this.firsts[to] = int((step >> 8n) & 255n);
      this.boths[to] = int((step >> 16n) & 255n);
      this.values[to] = int((step >> 32n) & 0xffffn);
      this.masks[to] = int(step >> 48n);
    }
    this.codes.push(dc, ac);
    return at;
  }

  protected decode(blocks: Int16Array, slots: Slot[], from: u32, to: u32): boolean {
    const start = Math.min(from * slots.length, 126), last = Math.min(to * slots.length, 126);
    this.decoded[64 * last + 64] = STOP;
    V.widest(d => this.deliver(d, blocks, start, this.takeSteps(d, start, last, slots.length)));
    this.decoded[64 * last + 64] = this.tableOf[last];
    return true;
  }

  /** How far it has come. With a processor that can move them at once, the coefficients are left in zigzag order. */
  private takeSteps<W extends Width>(d: Cpu<W>, start: Int<0, 126>, last: Int<0, 126>, inMcu: usize): u8 {
    const { input, lengths, firsts, boths, values, masks, decoded } = this, { data, end } = input, whole = data.subarray(0, end >>> 3);
    check(decoded.length >= 16640);
    let { buffer, position } = input;
    /** The last place that has been written or passed */
    let at: Int<0, 8191> = 64 * start + 63, table: u32 = decoded[at + 1], step: Int<0, 4095> = 0, used: u32 = 0;
    const put = (place: Int<0, 16383>, value: u16): void => {
      if (V.withAvx512(d) !== null && d.bytes === 64) decoded[place] = value;
      else decoded[(place & 0x3fc0) + placeOf(place & 63)] = value;
    };
    const look = (): void => void (step = (table + int(buffer >> 55n)) & 4095);
    const take = (): boolean => {
      "use inline";
      const place = (at + boths[step]) >>> 0, most = ((at + 1) | 63) >>> 0;
      if (place >= most) return false;
      const length = lengths[step], mask = masks[step], ends = length >= ENDS;
      buffer = rotl64(buffer, length & 63);
      used = (used + length) >>> 0;
      put(at + firsts[step], values[step]);
      put(place, EXTENDED[int(buffer & u64(mask)) + mask]);
      table = either(ends, decoded[most + 1], table | QUICK);
      at = either(ends, most, place) & 8191;
      look();
      return true;
    };
    look();
    for (;;) {
      position = (position + (used & 63)) >>> 0;
      used = 0;
      if ((position >>> 3) + 8 <= whole.length) {
        buffer = wrapU64(swap64(load64(whole, position >>> 3)) << u64(position & 7));
        if (take() && take() && take()) continue;
        position = (position + (used & 63)) >>> 0;
        used = 0;
      }
      if (at >= 64 * last + 63 || (position > end && (at & 63) === 63 && (at >> 6) % inMcu === 0)) break;
      buffer = bitsAt(data, end, position);
      look();
      const most = (at + 1) | 63;
      let length = lengths[step], first = firsts[step], both = boths[step], value = values[step], mask = masks[step];
      if (at + first >= most && first !== both) {
        const found = single(this.codes[table >> QUICK_BITS].search(buffer));
        length = int(found & 255n);
        first = both = int((found >> 8n) & 255n);
        mask = int(found >> 48n);
      }
      const place = Math.min(at + both, most), ends = length >= ENDS || place === most;
      buffer = rotl64(buffer, length & 63);
      position = (position + (length & 63)) >>> 0;
      put(Math.min(at + first, most), value);
      put(place, extend(int(buffer & 0xffffn), mask) & 0xffff);
      table = ends ? decoded[most + 1] : table | QUICK;
      at = (ends ? most : place) & 8191;
      look();
    }
    input.buffer = buffer;
    input.position = position;
    return at >> 6;
  }

  private deliver<W extends Width>(d: Cpu<W>, blocks: Int16Array, start: u8, end: u8): void {
    const { decoded, tableOf, blockOf, componentOf, predictions } = this, widest = V.withAvx512(d), zero = V.splat16(d, 0);
    check(decoded.length >= 16640 && blocks.length >= 16384);
    const evenRows = V.load(d, FROM_ZIGZAG, 0), oddRows = V.load(d, FROM_ZIGZAG, 64);
    for (let i = start; i < end; i++) {
      const from = 64 * i + 64, to = 64 * blockOf[i], component = componentOf[i] & 3;
      predictions[component] += decoded[from];
      if (widest !== null && d.bytes === 64) {
        const low = V.as8(V.load(d, decoded, from)), high = V.as8(V.load(d, decoded, from + 32));
        V.store(blocks, to, V.as16(V.permute8x2(widest, low, high, evenRows)));
        V.store(blocks, to + 32, V.as16(V.permute8x2(widest, low, high, oddRows)));
      } else for (let k = 0; k < 64; k += d.bytes >> 1) V.store(blocks, to + k, V.load(d, decoded, from + k));
      for (let k = 0; k < 64; k += d.bytes >> 1) V.store(decoded, from + k, zero);
      decoded[from] = tableOf[i];
      blocks[to] = predictions[component];
    }
  }

  /** They are overwritten for certain while the data has more than so many can take. */
  recycle(blocks: Int16Array, count: u32): void {
    if (this.restarts || this.input.position + MOST_BITS_IN_BLOCK * count > this.input.end) super.recycle(blocks, count);
  }

  protected restart(number: u8): void {
    this.input.restart(number);
    this.predictions.fill(0);
  }

  hasData(): boolean {
    return this.input.hasData;
  }

  isOver(): boolean {
    return this.input.isOver;
  }
}
