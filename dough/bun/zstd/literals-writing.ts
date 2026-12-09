"use dough";
"use on demand";
// The section of a block that has the literals
import {
  add,
  and,
  as16,
  as32,
  as64,
  as8,
  check,
  chooseBits,
  int,
  isInside,
  load,
  load16,
  mulAdd16,
  or,
  permute8,
  permute8x2,
  requires,
} from "dough";
import {
  shl,
  shr,
  shrEach32,
  shrEach64,
  simd512,
  splat16,
  splat32,
  splat64,
  store16,
  store32,
  sum8,
  topBits,
  u64,
  wrapU64,
  zipHigh,
  zipLow,
} from "dough";
import { ctz64, equalBits, popcount64, splat8, widest } from "dough";
import type { Cpu } from "dough";
import { Bits, areNotLong, canPack, endPacking, pack, packShort, startPacking } from "../lz/bits.ts";
import { Code } from "../lz/lengths.ts";
import { Encoding } from "./format.ts";
import { buildCells, CELLS, describe, firstCell, nextCell, normalize } from "./fse-writing.ts";
import { Distribution } from "./fse.ts";

const LONGEST = 11;
/** Where the rows and cells for weights are */
const ROWS = 768;
const WEIGHT_CELLS = 30720;
const code = new Code();
const weights: Inline<Uint8Array, 256> = new Uint8Array(256);
const weightCounts: Inline<Uint32Array, 16> = new Uint32Array(16);
const distribution = new Distribution();
const description: Inline<Uint8Array, 256> = new Uint8Array(256);
let described: u8 = 0;
/** By symbol: the bits at the top, and how many they are at the bottom. Of 16 bits, the lower and the upper halves are apart. */
const words: Inline<BigUint64Array, 256> = new BigUint64Array(256);
const halves: Inline<Uint8Array, 512> = new Uint8Array(512);
/** From the last of 64 to the first, so that the lower halves of the blocks have the first four of eight, or the first 32 */
const TURNED: Inline<Uint8Array, 128> = new Uint8Array(128);
for (let i = 0; i < 64; i++) {
  TURNED[i] = 63 - ((i & 51) | ((i & 4) << 1) | ((i & 8) >> 1));
  TURNED[64 + i] = 63 - ((i & 7) | ((i & 48) >> 1) | ((i & 8) << 2));
}

/** How long that is, or 128 if it does not work */
function compressWeights<W extends Width>(d: Cpu<W>, cells: Uint8Array, count: u8): u8 {
  requires(cells.length >= CELLS);
  let used = 0;
  for (let weight = 1; weight <= LONGEST; weight++) {
    let times = 0;
    for (let i = 0; i < count; i += d.bytes) times += popcount64(equalBits(load(d, weights, i), splat8(d, weight)));
    weightCounts[weight] = times;
    used += times;
  }
  weightCounts[0] = Math.max(count - used, 0);
  if (count < 8 || weightCounts[weights[0] & 15] === count) return 128;
  const header = new Bits();
  header.at = 1;
  normalize(d, distribution, weightCounts, count, count > 128 ? 6 : 5);
  describe(distribution, header, description);
  const bits = new Bits();
  bits.become(header);
  buildCells(cells, ROWS, WEIGHT_CELLS, distribution);
  const row = (i: int): u16 => load16(cells, ROWS + 2 * (weights[i & 255] & 15));
  let one = firstCell(cells, row(count - 1), distribution.counts[weights[count - 1]]);
  let other = firstCell(cells, row(count - 2), distribution.counts[weights[count - 2]]);
  for (let i = count - 3; i >= 0; i--) {
    const cell = nextCell(cells, row(i), one);
    bits.put(description, u64((one >> 4) & ((1 << (cell & 15)) - 1)), cell & 15);
    one = other;
    other = cell;
  }
  const log = distribution.log;
  bits.put(description, u64((((one >> 4) & ((1 << log) - 1)) | ((other >> 4) << log)) & 0xffff), 2 * log + 1);
  bits.align(description);
  return Math.min(bits.at - 1, 128);
}

/** How many bits the literals take with a code of their own, which is described then, or -1 if there is none */
export function makeCode<W extends Width>(d: Cpu<W>, frequencies: Uint32Array, cells: Uint8Array): int {
  requires(cells.length >= CELLS);
  code.list(d, frequencies);
  if (code.used < 2) return -1;
  const bits = code.choose(d, LONGEST);
  let longest = 0;
  for (let i = 0; i < code.used; i++) longest = Math.max(longest, code.length(i));
  const last = code.symbol(code.used - 1) & 255;
  weights.fill(0);
  for (let i = 0; i + 1 < code.used; i++) weights[code.symbol(i) & 255] = longest + 1 - code.length(i);
  const size = compressWeights(d, cells, last);
  const plain = (last + 1) >> 1;
  if (size < 128 && (size < plain || last > 128)) {
    description[0] = size;
    described = size + 1;
  } else {
    if (last > 128) return -1;
    description[0] = 127 + last;
    for (let i = 0; i < plain; i++) description[1 + i] = (weights[2 * i] << 4) | weights[2 * i + 1];
    described = plain + 1;
  }
  return bits + 8 * described;
}

/** By symbol */
export function noteLengths(into: Uint8Array): void {
  into.fill(0);
  for (let i = 0; i < code.used; i++) into[code.symbol(i)] = code.length(i);
}

function number<W extends Width>(d: Cpu<W>, lengths: Uint8Array): void {
  requires(lengths.length >= 256);
  for (let length = LONGEST, word = 0; length > 0; length--) {
    for (let i = 0; i < 256; i += d.bytes) {
      for (let same = equalBits(load(d, lengths, i), splat8(d, length)); same !== 0n; same &= same - 1n) {
        const symbol = (i + ctz64(same)) & 255;
        words[symbol] = wrapU64(u64(word) << 48n) | u64(length);
        if (d.bytes === 64) halves[symbol] = (word | length) & 255;
        if (d.bytes === 64) halves[256 + symbol] = word >> 8;
        word = (word + (1 << (16 - length))) & 0xffff;
      }
    }
  }
}

function putSome(bits: Bits, out: Uint8Array, literals: Uint8Array, from: int, end: int): void {
  let at = end;
  for (; at - 4 >= from && isInside(at - 4, literals.length - 3); at -= 4) {
    let word = 0n;
    let count = 0n;
    for (const i of [1, 2, 3, 4] as const) {
      const it = words[literals[at - i]];
      word = (word >> (it & 63n)) | (it & 0xffff000000000000n);
      count = wrapU64(count + it);
    }
    bits.put(out, word >> (wrapU64(0n - count) & 63n), Math.min(int(count & 63n), 56));
  }
  while (at > from) {
    const it = words[literals[--at]];
    bits.put(out, it >> (wrapU64(0n - it) & 63n), int(it & 15n));
  }
}

/** From the end, until they do not fit. It says how far it has come. */
function putMany<L extends Exact<boolean>>(
  d: Cpu<512, "avx2" | "avx512">,
  areLong: L,
  bits: Bits,
  out: Uint8Array,
  literals: Uint8Array,
  end: int,
): int {
  "use noinline";
  if (literals.length < 64 || out.length < 128) return end;
  const turned = load(d, TURNED, areLong ? 64 : 0);
  const room = out.length - 127;
  const upper = splat64(d, 0xffffffff00000000n);
  const lookUp = (at: Int<0, 256>, some: u8x64): u8x64 => {
    const low = permute8x2(d, load(d, halves, at), load(d, halves, at + 64), some);
    return chooseBits(d, topBits(some), permute8x2(d, load(d, halves, at + 128), load(d, halves, at + 192), some), low);
  };
  const fours = (entries: u32x16): [u64x8, u64x8] => {
    const lengths = and(entries, splat32(d, 0x000f000f));
    const top = splat32(d, 0xfff00000);
    const twos = as64(or(and(entries, top), shrEach32(d, and(shl(entries, 16), top), shr(lengths, 16))));
    return [or(and(twos, upper), shrEach64(d, shl(twos, 32), shr(as64(mulAdd16(as16(lengths), splat16(d, 1))), 32))), sum8(as8(lengths))];
  };
  let p = startPacking(d, bits);
  let at = end;
  for (; isInside(at - 64, literals.length - 63) && isInside(p.at, room); at -= 64) {
    const some = permute8(d, load(d, literals, at - 64), turned);
    const low = lookUp(0, some),
      high = lookUp(256, some);
    const [first, ofFirst] = fours(as32(zipLow(low, high)));
    const [second, ofSecond] = fours(as32(zipHigh(low, high)));
    if (areLong) {
      const areUsual = canPack(d, ofFirst) && canPack(d, ofSecond);
      p = areUsual ? pack(d, out, p, first, ofFirst) : packShort(d, out, p, first, ofFirst);
      check(isInside(p.at, room + 64));
      p = areUsual ? pack(d, out, p, second, ofSecond) : packShort(d, out, p, second, ofSecond);
    } else {
      const both = add(ofFirst, ofSecond);
      const words = or(second, shrEach64(d, first, ofSecond));
      if (canPack(d, both)) p = pack(d, out, p, words, both);
      else if (areNotLong(d, both)) p = packShort(d, out, p, words, both);
      else break;
    }
  }
  endPacking(d, bits, p);
  return at;
}

function putStream(bits: Bits, out: Uint8Array, literals: Uint8Array, areLong: boolean): void {
  const most = simd512();
  for (let at: int = literals.length | 0; at > 0;) {
    if (most !== null) at = areLong ? putMany(most, true, bits, out, literals, at) : putMany(most, false, bits, out, literals, at);
    const from = most === null ? 0 : Math.max(at - 64, 0);
    putSome(bits, out, literals, from, at);
    at = from;
  }
  bits.put(out, 1n, 1);
  bits.align(out);
}

export function plainHeader(count: int): Int<1, 3> {
  return count < 32 ? 1 : count < 4096 ? 2 : 3;
}

export function codedHeader(count: int): Int<3, 5> {
  return count < 1024 ? 3 : count < 16384 ? 4 : 5;
}

/** As they are, or the one that they all are */
export function putPlain(bits: Bits, out: Uint8Array, literals: Uint8Array, encoding: Encoding): void {
  const count = literals.length;
  const header = plainHeader(count);
  store32(out, bits.at, (encoding | (header === 1 ? count << 3 : (header === 2 ? 4 : 12) | (count << 4))) >>> 0);
  const part = encoding === Encoding.Rle ? literals.subarray(0, 1) : literals;
  out.set(part, bits.at + header);
  bits.at += header + part.length;
}

/** With the code that has these `lengths`, which is the one that was made last unless it is repeated. They take `size` bits. */
export function putCoded(bits: Bits, out: Uint8Array, literals: Uint8Array, encoding: Encoding, lengths: Uint8Array, size: int): void {
  requires(lengths.length >= 256);
  const count = literals.length;
  const header = codedHeader(count);
  const start = bits.at;
  const areLong = size > 6 * count;
  widest(d => number(d, lengths));
  bits.at += header;
  if (encoding === Encoding.Compressed) {
    out.set(description.subarray(0, described), bits.at);
    bits.at += described;
  }
  if (count < 256) putStream(bits, out, literals, areLong);
  else {
    const sizes = bits.at;
    const share = (count + 3) >> 2;
    bits.at += 6;
    for (let i = 0, from = 0; i < 4; i++, from += share) {
      const before = bits.at;
      putStream(bits, out, literals.subarray(from, from + share), areLong);
      if (i < 3) store16(out, sizes + 2 * i, (bits.at - before) & 0xffff);
    }
  }
  const width = 4 * header - 2;
  const fields =
    u64(encoding | ((count < 256 ? 0 : header - 2) << 2) | ((count & 0x3ffff) << 4)) |
    wrapU64(u64((bits.at - start - header) & 0x3ffff) << u64(4 + width));
  for (let i = 0; i < header; i++) out[start + i] = int((fields >> u64(8 * i)) & 255n);
}
