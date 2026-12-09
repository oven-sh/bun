"use dough";
"use on demand";
// How a stream describes a prefix code, and the tables in which the next bits are looked up
import { check, clz64, ctz64, int, load, load32, load64, splat32, splat64, store, store32, store64, u64, widest, wrapU64 } from "dough";
import { and, as16, as8, choose, gtSigned, shr, simd128, simd256, splat8 } from "dough";
import type { Cpu } from "dough";
import { bitsAt } from "../zstd/fse.ts";
import { LENGTH_ORDER, Problem } from "./format.ts";
import { FOREST, PAIRS, shared, User, WORK } from "./work.ts";

/**
 * The lowest byte of an entry says how many bits it stands for. With this, it leads to a table for longer codewords:
 * the next byte says for how many more bits, and the upper half of 32 bits how many entries it is behind the first of the tree.
 */
export const LINK = 0x80;
export type Root = Int<8, 11>;

/** How to go on after a command: below `Repeats` with so many literals and a distance, and from there on without a distance */
export const enum Way {
  Repeats = 6,
  Many = 12,
  Link,
  Slowly = 15,
}

export const enum Entries {
  /** Of 32 bits, and the others of 64 */
  Narrow,
  Distances,
  Commands,
}

const REVERSED: Inline<Uint16Array, 2048> = new Uint16Array(2048);
for (let i = 1; i < 2048; i++) REVERSED[i] = (REVERSED[i >> 1] >> 1) | ((i & 1) << 10);
/** By the next four bits: how many it takes, a length of the code for lengths, and for how many of 32 cases that stands */
const SHORT_LENGTHS: Inline<Uint32Array, 16> = new Uint32Array(16);
[0, 4, 3, 2, 0, 4, 3, 1, 0, 4, 3, 2, 0, 4, 3, 5].forEach((length, i) => {
  SHORT_LENGTHS[i] = ((i & 3) < 3 ? 2 : (i & 7) < 7 ? 3 : 4) | (length << 8) | (((32 >> length) & 31) << 16);
});
const ORDER_BITS: Inline<Uint32Array, 32> = new Uint32Array(32);
const TURNED: Inline<Uint8Array, 32> = new Uint8Array(32);
for (let i = 0; i < 32; i++) {
  ORDER_BITS[i] = 1 << LENGTH_ORDER[i];
  TURNED[i] = REVERSED[i] >> 6;
}
/** By length, for how many of 32768 cases a codeword stands */
const SHARES: Inline<Int32Array, 16> = new Int32Array(16);
for (let length = 1; length < 16; length++) SHARES[length] = 32768 >> length;
/** By how many bits a command takes */
const SLOWLY: Inline<BigUint64Array, 64> = new BigUint64Array(64);
SLOWLY.fill(u64(Way.Slowly) << 48n, 24);
const STARTS: Inline<Uint16Array, 16> = new Uint16Array(16);
for (let length = 0; length < 16; length++) STARTS[length] = length > 0 && length <= 9 ? 2 << length : 2048 + ((length - 10) & 15) * 768;

/** Of the code that has been read: the symbols by the length of their codewords */
let lists = new Uint16Array(0);
const ends: Inline<Uint16Array, 16> = new Uint16Array(16);
/** The only symbol, which takes no bits, or -1 */
let only: int = -1;
/** By the next five bits the symbol, and then how many it takes */
const precode: Inline<Uint8Array, 64> = new Uint8Array(64);
/** By length, a bit for each symbol of that code */
const holders: Inline<Uint32Array, 8> = new Uint32Array(8);

function add(into: Uint16Array, length: Int<0, 15>, symbol: u16): void {
  "use inline";
  into[ends[length]++ & 8191] = symbol;
}

function countOf(length: Int<0, 15>): u16 {
  "use inline";
  return (ends[length] - STARTS[length]) & 0xffff;
}

/** `word` has 15 bits, of which the first is the highest. */
function turned(word: int): u16 {
  "use inline";
  return REVERSED[(word >> 4) & 2047] | ((REVERSED[word & 15] >> 7) << 11);
}

function readSimple(input: Uint8Array, from: int, size: int, width: Int<1, 11>): int {
  const bits = bitsAt(input, from);
  const count = int(bits & 3n) + 1;
  const symbol = (i: Int<0, 3>): int => (i < count ? int((bits >> u64(2 + i * width)) & 2047n) & ((1 << width) - 1) : 4096 + i);
  for (const i of [0, 1, 2, 3] as const) {
    if (i < count && from + 2 + (i + 1) * width > 8 * input.length) return from + 64;
    if (i < count && symbol(i) >= size) return -Problem.SimpleHuffmanAlphabet;
  }
  const a = symbol(0),
    b = symbol(1),
    c = symbol(2),
    d = symbol(3);
  if (a === b || a === c || a === d || b === c || b === d || c === d) return -Problem.SimpleHuffmanSame;
  const end = from + 2 + count * width;
  const isUneven = count === 3 || (count === 4 && ((bits >> u64(end - from)) & 1n) === 1n);
  if (count === 1) only = a;
  for (const i of [0, 1, 2, 3] as const) {
    if (i >= count) break;
    const length = isUneven ? Math.min(i + 1, count - 1) : count >> 1;
    let at: int = ends[length]++;
    for (; at > STARTS[length] && lists[(at - 1) & 8191] > symbol(i); at--) lists[at & 8191] = lists[(at - 1) & 8191];
    lists[at & 8191] = symbol(i) & 0xffff;
  }
  return count === 4 ? end + 1 : end;
}

function buildPrecode<W extends Width>(d: Cpu<W>): void {
  let low = splat8(d, 0),
    high = low;
  let last = 255;
  for (let length = 1; length <= 5; length++) {
    for (let left = holders[length]; left !== 0; left = (left & (left - 1)) >>> 0, last = (last + (32 >> length)) & 255) {
      const key = splat8(d, (length << 5) | (ctz64(u64(left)) & 31)),
        behind = splat8(d, last);
      low = choose(gtSigned(load(d, TURNED, 0), behind), key, low);
      if (d.bytes === 16) high = choose(gtSigned(load(d, TURNED, 16), behind), key, high);
    }
  }
  for (const at of [0, 16] as const) {
    if (at !== 0 && d.bytes !== 16) break;
    const keys = at === 0 ? low : high;
    store(precode, at, and(keys, splat8(d, 31)));
    store(precode, 32 + at, and(as8(shr(as16(keys), 5)), splat8(d, 7)));
  }
}

function readPrecode(input: Uint8Array, from: int, skipped: Int<0, 3>): int {
  let at = from;
  let space: i32 = 32;
  let i: Int<0, 18> = skipped;
  holders.fill(0);
  for (const end of [9, 18] as const) {
    // The highest bit tells how many are gone.
    let bits = bitsAt(input, at) | (1n << 63n);
    for (; i < end && space > 0; i++) {
      const entry = SHORT_LENGTHS[int(bits & 15n)];
      bits >>= u64(entry & 63);
      holders[(entry >> 8) & 7] |= ORDER_BITS[i];
      space = (space - (entry >>> 16)) | 0;
    }
    at += clz64(bits);
  }
  if (at > 8 * input.length) return at;
  if (space !== 0) {
    const used = holders[1] | holders[2] | holders[3] | holders[4] | holders[5];
    if (used === 0 || (used & (used - 1)) !== 0) return -Problem.ClSpace;
    precode.fill(31 - Math.clz32(used), 0, 32);
    precode.fill(0, 32);
    return at;
  }
  const wide = simd256();
  if (wide === null) buildPrecode(simd128());
  else buildPrecode(wide);
  return at;
}

function readLengths<W extends Width>(d: Cpu<W>, input: Uint8Array, from: int, size: u16): int {
  const into = lists.subarray(0);
  check(into.length >= 8192);
  let at = from;
  let symbol: i32 = 0;
  let space: i32 = 32768;
  let last: Int<0, 15> = 8;
  let kind = 0;
  let run: i32 = 0;
  while (symbol < size && space > 0) {
    let bits = bitsAt(input, at) | (1n << 63n);
    // While eight of them are left
    while (bits >= 1n << 14n && symbol < size && space > 0) {
      const code = precode[int(bits & 31n)];
      bits >>= u64(precode[32 + int(bits & 31n)] & 63);
      if (code < 16) {
        add(into, code, symbol & 0xffff);
        symbol = (symbol + 1) | 0;
        last = code === 0 ? last : code;
        kind = 0;
        space = (space - SHARES[code]) | 0;
        continue;
      }
      const extra = (code - 14) & 3;
      const before = code === kind ? run : 0;
      run = ((code === kind ? (run - 2) << extra : 0) + (int(bits & 7n) & ((1 << extra) - 1)) + 3) | 0;
      kind = code;
      bits >>= u64(extra);
      const end = (symbol + run - before) | 0;
      if (end > size) return at + clz64(bits) > 8 * input.length ? at + clz64(bits) : -Problem.HuffmanSpace;
      if (code === 17) symbol = end;
      for (; symbol < end && space >= 0; symbol = (symbol + 1) | 0, space = (space - SHARES[last]) | 0) add(into, last, symbol & 0xffff);
    }
    at += clz64(bits);
    if (at > 8 * input.length) return at;
  }
  return space === 0 ? at : -Problem.HuffmanSpace;
}

/** For `size` symbols, which take `width` bits in a simple code. It says where it ends, which may be behind the input, or the negated problem. */
export function readCode(input: Uint8Array, from: int, size: int, width: Int<1, 11>): int {
  const kind = int(bitsAt(input, from) & 3n);
  if (lists.length === 0) lists = new Uint16Array(8192);
  ends.set(STARTS);
  only = -1;
  if (kind === 1) return readSimple(input, from + 2, size, width);
  const at = readPrecode(input, from + 2, kind);
  return at < 0 || at > 8 * input.length ? at : widest(d => readLengths(d, input, at, size & 0xffff));
}

/** How many of 32768 cases need more bits than so many */
export function shareBeyond(bits: Int<1, 14>): int {
  let share = 0;
  for (let length = bits + 1; length < 16; length++) share += countOf(length) << (15 - length);
  return share;
}

/** The average length of a codeword, in 32768ths */
export function averageLength(): int {
  let sum = 0;
  for (let length = 1; length < 16; length++) sum += length * (countOf(length) << (15 - length));
  return sum;
}

/** It says how many entries there are: no more than the symbols, `1 << root` and `1 << (15 - root)` together. */
function build<W extends Width, K extends Exact<int>>(d: Cpu<W>, kind: K, table: Uint8Array, root: Root, templates: Uint8Array): int {
  "use noinline";
  const listed = lists.subarray(0);
  const shift = kind === Entries.Narrow ? 2 : 3;
  // It is added for each bit of the codeword.
  const ofLength = kind === Entries.Narrow ? 1n : 0x0101n;
  check(listed.length >= 8192 && table.length >= 65536 && templates.length >= (shift === 2 ? 1088 : 8192));
  const entryOf = (symbol: u16, added: u64): u64 => {
    if (shift === 2) return wrapU64(u64(load32(templates, 4 * Math.min(symbol, 271))) + added);
    const entry = wrapU64(load64(templates, 8 * (symbol & 1023)) + added);
    return kind === Entries.Commands ? entry | SLOWLY[int(entry & 63n)] : entry;
  };
  const put = (at: int, entry: u64): void =>
    shift === 2 ? store32(table, 4 * (at & 8191), int(entry & 0xffffffffn)) : store64(table, 8 * (at & 8191), entry);
  if (only >= 0) {
    const entry = entryOf(only & 0xffff, 0n);
    for (let i = 0; i < 1 << (root + shift); i += d.bytes) {
      if (shift === 2) store(table, i, splat32(d, int(entry & 0xffffffffn)));
      else store(table, i, splat64(d, entry));
    }
    return 1 << root;
  }
  let high = 0;
  let sum = 0n;
  for (let length = 1; length <= root; length++) {
    const half = high === 0 ? 0 : (1 << (length - 1 + shift)) & 16383,
      end = ends[length] & 8191,
      step = 2048 >> length;
    if (half <= d.bytes) store(table, half, load(d, table, 0));
    else {
      for (let i = 0; i < half; i += 2 * d.bytes) {
        store(table, half + i, load(d, table, i));
        store(table, half + i + d.bytes, load(d, table, i + d.bytes));
      }
    }
    sum = wrapU64(sum + ofLength);
    for (let i = STARTS[length]; i < end; i++, high = (high + step) & 4095) put(REVERSED[high & 2047], entryOf(listed[i], sum));
  }
  let size = 1 << root;
  if (high === 2048) return size;
  let word = high << 4;
  let start = 0;
  let more = 0;
  for (let length = root + 1; length < 16 && word < 32768; length++) {
    const added = wrapU64(u64(length) * ofLength);
    for (let i = STARTS[length]; i < ends[length]; i++, word += 32768 >> length) {
      if ((word & ((32768 >> root) - 1)) === 0) {
        let left = (32768 >> root) - ((ends[length] - i) << (15 - length));
        for (more = length - root; left > 0 && root + more < 15; left -= countOf((root + more) & 15) << (15 - root - more)) more++;
        put(REVERSED[(word >> 4) & 2047], u64((LINK | (more << 8) | (size << 16)) >>> 0) | (u64(Way.Link) << 48n));
        start = size;
        size += 1 << more;
      }
      const entry = entryOf(listed[i & 8191], added);
      for (let at = turned(word) >> root; at < 1 << more; at += 1 << (length - root)) put(start + at, entry);
    }
  }
  return size;
}

/** The length of the literals, how many they are (a byte each), and the literals */
export function pair<W extends Width>(d: Cpu<W>, work: Uint8Array, tree: u32, root: Root): void {
  const singles = work.subarray(tree);
  check(work.length >= WORK && singles.length >= 8192);
  for (let i = 0; i < 1 << root; i++) {
    const first = load32(singles, 4 * (i & 2047));
    const length = first & 15;
    const second = load32(singles, 4 * ((i >> length) & 2047));
    const alone = length | 0x100 | ((first & 0xff00) << 8);
    const added = (second & 15) + 0x100 + ((second & 0xff00) << 16);
    store32(work, PAIRS + 4 * (i & 2047), (first & LINK) !== 0 ? 0 : (alone + (length + (second & 255) <= root ? added : 0)) >>> 0);
  }
}

/** The trees of a meta-block */
export class Forest extends User {
  /** For the code that has been read. It says where the tree starts, which is at `place` unless that is 0. */
  add<K extends Exact<int>>(kind: K, root: Root, templates: Uint8Array, place: u32): u32 {
    const start = place === 0 ? FOREST + this.used : place;
    const entries = widest(d => build(d, kind, shared.bytes.subarray(start), root, templates));
    const size = ((kind === Entries.Narrow ? 4 : 8) * entries + 15) & -16;
    if (place !== 0) return this.fills(place, size), place;
    this.used += size;
    this.makeRoom();
    return start;
  }
}

export function lookUp(forest: Uint8Array, tree: u32, root: Root, bits: u64): u32 {
  "use inline";
  const entry = load32(forest, tree + 4 * (int(bits & 2047n) & ((1 << root) - 1)));
  if ((entry & LINK) === 0) return entry;
  return load32(forest, tree + 4 * ((entry >>> 16) + (int((bits >> u64(root)) & 127n) & ((1 << ((entry >> 8) & 7)) - 1))));
}

export function lookUpWide(forest: Uint8Array, tree: u32, root: Root, bits: u64): u64 {
  "use inline";
  const entry = load64(forest, tree + 8 * (int(bits & 2047n) & ((1 << root) - 1)));
  if ((entry & u64(LINK)) === 0n) return entry;
  return load64(
    forest,
    tree + 8 * (int((entry >> 16n) & 0xffffn) + (int((bits >> u64(root)) & 127n) & ((1 << int((entry >> 8n) & 7n)) - 1))),
  );
}
