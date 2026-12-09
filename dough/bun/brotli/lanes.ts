"use dough";
// Long runs of literals. Decoding from a wrong place soon falls in step with the codes, so several parts are decoded at once.
import { clz64, ctz64, int, load16, load32, load64, partOf, store16, u64, willWrite } from "dough";
import { below, seldom } from "./blocks.ts";
import { LINK } from "./codes.ts";
import type { Root } from "./codes.ts";
import { DISTANCES, LITERAL_TREES, PARTS, WORK } from "./work.ts";

/** With fewer literals, it does not pay. */
export const WORTH_LANES = 384;
/** So many codes from a root fit in a word. */
const GROUP = 5;
const MOST_GROUPS = 64;
/** Above the bits, to tell how many are gone */
const MARK = 1n << 63n;
/** By lane: the literals, and where each group starts */
const LITERALS = DISTANCES;
const STARTS = LITERALS + 4 * 512;
/** A copy of as much input as four lanes can take */
const INPUT = STARTS + 4 * 256;
const WINDOW = 2416;
type Bit = Int<0, 32767>;

export class Run implements Value {
  constructor(
    /** In bits */
    public at: int,
    public made: usize,
  ) {}
}

function wordAt(work: Uint8Array, bit: Bit): u64 {
  "use inline";
  return (load64(work, INPUT + (bit >> 3)) >> u64(bit & 7)) | MARK;
}

function treeAfter<K extends Exact<boolean>>(inContext: K, work: Uint8Array, older: u32, newer: u32): u16 {
  "use inline";
  return inContext ? load16(partOf(work, LITERAL_TREES + 2 * ((older >>> 16) & 255), 512), 2 * (newer >>> 24)) : load16(work, LITERAL_TREES);
}

function inRoot(work: Uint8Array, tree: u16, mask: Int<0, 2047>, word: u64): u32 {
  "use inline";
  return load32(work, 8 * tree + 4 * (int(word & 2047n) & mask));
}

function linked(work: Uint8Array, tree: u16, root: Root, link: u32, word: u64): u32 {
  "use inline";
  return load32(work, 8 * tree + 4 * (((link >>> 16) + int(below(word >> u64(root), u64((link >> 8) & 255)) & 127n)) & 8191));
}

class Lane implements Value {
  private word: u64 = 0n;
  constructor(
    public bit: Bit,
    private older: u32,
    private newer: u32,
  ) {}

  begin(work: Uint8Array, note: Int<0, 8191>): void {
    "use inline";
    store16(work, STARTS + note, this.bit);
    this.word = wordAt(work, this.bit);
  }

  step<K extends Exact<boolean>>(inContext: K, work: Uint8Array, root: Root, mask: Int<0, 2047>, to: Int<0, 2047>): void {
    "use inline";
    const tree = treeAfter(inContext, work, this.older, this.newer), word = this.word;
    let entry = inRoot(work, tree, mask, word);
    this.word = word >> u64(entry & 63);
    if ((entry & LINK) !== 0) {
      seldom();
      const bit = (this.bit + clz64(word)) & 32767;
      entry = linked(work, tree, root, entry, wordAt(work, bit));
      this.bit = (bit + (entry & 15)) & 32767;
      this.word = wordAt(work, this.bit);
    }
    work[LITERALS + to] = (entry >> 8) & 255;
    this.older = this.newer;
    this.newer = entry;
  }

  end(): void {
    "use inline";
    this.bit = (this.bit + clz64(this.word)) & 32767;
  }
}

function decode<K extends Exact<boolean>>(inContext: K, work: Uint8Array, root: Root, from: Bit, stride: Bit, older: u32, newer: u32, groups: Int<0, 64>): void {
  "use inline";
  const mask = ((1 << root) - 1) & 2047;
  const a = new Lane(from, older, newer), b = new Lane((from + stride) & 32767, older, newer);
  const c = new Lane((from + 2 * stride) & 32767, older, newer), d = new Lane((from + 3 * stride) & 32767, older, newer);
  for (let group = 0; group < groups; group++) {
    a.begin(work, 2 * group);
    b.begin(work, 256 + 2 * group);
    c.begin(work, 512 + 2 * group);
    d.begin(work, 768 + 2 * group);
    for (const i of [0, 1, 2, 3, 4] as const) {
      a.step(inContext, work, root, mask, GROUP * group + i);
      b.step(inContext, work, root, mask, 512 + GROUP * group + i);
      c.step(inContext, work, root, mask, 1024 + GROUP * group + i);
      d.step(inContext, work, root, mask, 1536 + GROUP * group + i);
    }
    a.end();
    b.end();
    c.end();
    d.end();
  }
  store16(work, STARTS + 2 * groups, a.bit);
  store16(work, STARTS + 256 + 2 * groups, b.bit);
  store16(work, STARTS + 512 + 2 * groups, c.bit);
  store16(work, STARTS + 768 + 2 * groups, d.bit);
}

function partsOf<K extends Exact<boolean>>(inContext: K, work: Uint8Array, byte: u8): u32 {
  "use inline";
  return inContext ? (load16(work, PARTS + 2 * byte) << 16) >>> 0 : 0;
}

/** Whether that paid */
function inLanes<K extends Exact<boolean>>(inContext: K, work: Uint8Array, root: Root, guess: u16, input: Uint8Array, out: Uint8Array, run: Run): boolean {
  "use noinline";
  if (work.length < WORK) return false;
  willWrite(out);
  const mask = ((1 << root) - 1) & 2047;
  let made = run.made, older = partsOf(inContext, work, out[made - 2]), newer = partsOf(inContext, work, out[made - 1]);
  let bitsFor256: u16 = guess, overlap: u16 = 3 * GROUP, misses = 0;
  while (misses < 2) {
    const origin = Math.trunc(run.at / 8), window = input.subarray(origin, origin + WINDOW), last = 8 * window.length;
    const groups = Math.min(Math.trunc(Math.min(out.length - made, Math.trunc((last * 240) / (bitsFor256 + 1))) / (4 * GROUP)), MOST_GROUPS);
    const count = groups * GROUP, firstBit = run.at & 7, firstMade = made;
    if (8 * count < WORTH_LANES) break;
    work.set(window, INPUT);
    const stride = Math.imul(count - Math.min(overlap, Math.trunc(count / 3)), bitsFor256) >> 8;
    decode(inContext, work, root, firstBit, stride & 8191, older, newer, groups);
    let bit: Bit = firstBit, oneByOne = 0;
    lanes: for (let lane = 0; lane < 4; lane++) {
      for (let group = 0; group < groups; group++) {
        const start = load16(work, STARTS + 256 * lane + 2 * group), from = LITERALS + 512 * lane + GROUP * group;
        for (; bit < start; oneByOne++) {
          const tree = treeAfter(inContext, work, older, newer), word = wordAt(work, bit), first = inRoot(work, tree, mask, word);
          const entry = (first & LINK) !== 0 ? linked(work, tree, root, first, word) : first;
          if (made >= out.length || bit + (entry & 15) > last) break lanes;
          out[made++] = (entry >> 8) & 255;
          bit = (bit + (entry & 15)) & 32767;
          older = newer;
          newer = entry;
        }
        if (bit !== start) continue;
        if (inContext && made !== firstMade) {
          const before = partsOf(inContext, work, work[from - 2]), latest = partsOf(inContext, work, work[from - 1]);
          if (group === 0 || ((latest ^ newer) & 0xff0000) !== 0) continue;
          if (treeAfter(inContext, work, before, latest) !== treeAfter(inContext, work, older, newer)) continue;
        }
        const rest = count - GROUP * group, end = load16(work, STARTS + 256 * lane + 2 * groups);
        if (made + rest > out.length || end > last) break lanes;
        out.set(work.subarray(from, from + rest), made);
        made += rest;
        bit = end & 32767;
        older = partsOf(inContext, work, out[made - 2]);
        newer = partsOf(inContext, work, out[made - 1]);
        break;
      }
    }
    run.at = 8 * origin + bit;
    run.made = made;
    if (made === firstMade) break;
    bitsFor256 = Math.trunc(((bit - firstBit) * 256) / (made - firstMade)) & 4095;
    overlap = (((3 * overlap + oneByOne) >> 2) + (GROUP >> 1)) & 8191;
    misses = oneByOne > count ? misses + 1 : 0;
  }
  return misses === 0;
}

/** From one tree, most of whose codes are that long: seven at once, as far as they are */
function byUsualLength(work: Uint8Array, root: Root, usual: Int<1, 8>, input: Uint8Array, out: Uint8Array, run: Run): void {
  "use noinline";
  if (work.length < WORK) return;
  willWrite(out);
  const mask = ((1 << root) - 1) & 2047, tree = load16(work, LITERAL_TREES);
  let { at, made } = run;
  for (let byte = Math.trunc(at / 8); made + 8 <= out.length && byte >= 0 && byte + 16 <= input.length; byte = Math.trunc(at / 8)) {
    let word = load64(input, byte) >> u64(at & 7), odd = 128;
    for (const i of [0, 1, 2, 3, 4, 5, 6] as const) {
      const entry = inRoot(work, tree, mask, word);
      out[made + i] = (entry >> 8) & 255;
      odd |= (entry & 255) === usual ? 0 : 1 << i;
      word >>= u64(usual);
    }
    if (odd === 128) {
      made += 7;
      at += 7 * usual;
      continue;
    }
    const some = ctz64(u64(odd)) & 7, rest = (at & 7) + some * usual, bits = load64(input, byte + (rest >> 3)) >> u64(rest & 7);
    const first = inRoot(work, tree, mask, bits), entry = (first & LINK) !== 0 ? linked(work, tree, root, first, bits) : first;
    out[made + some] = (entry >> 8) & 255;
    made += some + 1;
    at += some * usual + (entry & 15);
  }
  run.at = at;
  run.made = made;
}

function inTurn<K extends Exact<boolean>>(inContext: K, work: Uint8Array, root: Root, input: Uint8Array, out: Uint8Array, run: Run): void {
  "use noinline";
  if (work.length < WORK) return;
  willWrite(out);
  const mask = ((1 << root) - 1) & 2047;
  let { at, made } = run;
  let older = partsOf(inContext, work, out[made - 2]), newer = partsOf(inContext, work, out[made - 1]);
  for (let byte = Math.trunc(at / 8); made + 3 <= out.length && byte >= 0 && byte + 8 <= input.length; byte = Math.trunc(at / 8)) {
    let word = load64(input, byte) >> u64(at & 7);
    for (const i of [0, 1, 2] as const) {
      const tree = treeAfter(inContext, work, older, newer);
      older = newer;
      newer = inRoot(work, tree, mask, word);
      if ((newer & LINK) !== 0) {
        seldom();
        newer = linked(work, tree, root, newer, word);
      }
      out[made + i] = (newer >> 8) & 255;
      at += newer & 15;
      word >>= u64(newer & 63);
    }
    made += 3;
  }
  run.at = at;
  run.made = made;
}

/** Moves `run`, which has made two bytes or more, closer to the end of `out`. Whether it is worth trying again to be `clever`. */
export function readMany<K extends Exact<boolean>>(inContext: K, clever: boolean, work: Uint8Array, root: Root, input: Uint8Array, out: Uint8Array, run: Run): boolean {
  "use inline";
  if (clever && out.length - run.made >= WORTH_LANES) {
    const tree = treeAfter(inContext, work, partsOf(inContext, work, out[run.made - 2]), partsOf(inContext, work, out[run.made - 1]));
    const counts: Inline<Uint16Array, 16> = new Uint16Array(16);
    let bits = 0, usual = 0;
    for (let i = 0; i < 256; i++) {
      const entry = load32(work, 8 * tree + 4 * i), length = (entry & LINK) !== 0 ? 11 : entry & 15;
      bits += length;
      if (++counts[length] === 224) usual = length;
    }
    if (!inContext && usual >= 1 && usual <= 8) byUsualLength(work, root, usual, input, out, run);
    else clever = inLanes(inContext, work, root, bits & 4095, input, out, run);
  }
  inTurn(inContext, work, root, input, out, run);
  return clever;
}
