"use dough";
// Counts tokens and writes them.
import { add, and, as32, as64, as8, blend32, blocksBefore, check, eq, gtSigned, int, isInside, isZero, join, lane, load16 } from "dough";
import { load32, load64, loadSplat32, loadU32s, low, max8, min32, mulAdd16, oddBlocks, or, pack32, partOf, permute32, pick32 } from "dough";
import { requires, shl, shr, shrEach64, slide, splat64, splat8, store, store16, store64, sub, subarray, sum8, u32x4, u64 } from "dough";
import { unzip64, wrapU64, xor } from "dough";
import { all, all16, halves, sum } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { log2OfHalves } from "./codes.ts";
import type { Bits } from "./header.ts";
import { LOCAL, WORK } from "./layout.ts";
import type { Early } from "./layout.ts";

const COUNTS = LOCAL;
const LEN = 2 * (1024 + 64);
const SECOND = 2 * (512 + 32);

/** Roughly: the first 12 of each 49 */
export function count(d: D, w: Uint8Array, tokens: Lasting<u32[]>, isRough: boolean, frequencies: Early): void {
  "use noinline";
  requires(w.length >= WORK);
  // So that an addition waits less often for the one before it.
  const others = tokens.length < (isRough ? 4096 : 1024) ? COUNTS : COUNTS + LEN;
  for (let at = COUNTS; at < others + LEN; at += 32) store(w, at, all(d, 0));
  const note = (to: Int<0, 65536>, token: u32): void => {
    "use inline";
    const first = to + 2 * (token & 511),
      second = to + SECOND + 2 * (token >>> 23);
    store16(w, first, (load16(w, first) + 1) & 0xffff);
    store16(w, second, (load16(w, second) + 1) & 0xffff);
  };
  for (let group = 0; isRough && group + 49 <= tokens.length; group += 49) {
    for (const i of [0, 2, 4, 6, 8, 10] as const) {
      note(COUNTS, tokens[group + i]);
      note(others, tokens[group + i + 1]);
    }
  }
  for (let i = 1; !isRough && i < tokens.length; i += 2) {
    note(COUNTS, tokens[i - 1]);
    note(others, tokens[i]);
  }
  if (!isRough && tokens.length % 2 !== 0) note(COUNTS, tokens[tokens.length - 1]);
  if (others !== COUNTS) {
    for (let i = 0; i < SECOND + 576; i += 32) store(w, COUNTS + i, add(halves(d, w, COUNTS + i), halves(d, w, COUNTS + LEN + i)));
  }
  for (let i = 0; i < 512; i += 32) store(w, frequencies + i, add(halves(d, w, COUNTS + i), halves(d, w, COUNTS + SECOND + i)));
  store(w, frequencies + 576, halves(d, w, COUNTS + SECOND + 512));
  store(w, frequencies + 608, halves(d, w, COUNTS + SECOND + 544));
  store16(w, frequencies + 576, load16(w, COUNTS + SECOND + 514));
  store16(w, frequencies + 578, load16(w, COUNTS + SECOND + 512));
  // Each time that the lengths are halved, four more symbols are complete.
  const lengths = COUNTS + 512;
  store64(w, frequencies + 568, u64(load16(w, lengths + 510)) << 16n);
  store16(w, lengths + 510, 0);
  store16(w, frequencies + 512, 0);
  store64(w, frequencies + 514, load64(w, lengths));
  store64(w, frequencies + 522, load64(w, lengths + 8));
  for (let extraBits = 1; extraBits <= 5; extraBits++) {
    for (let i = 0; i < Math.max(256 >> extraBits, 16); i += 16) {
      const a = mulAdd16(halves(d, w, lengths + 4 * i), all16(d, 1)),
        b = mulAdd16(halves(d, w, lengths + 4 * i + 32), all16(d, 1));
      store(w, lengths + 2 * i, unzip64(pack32(a, b)));
    }
    store64(w, frequencies + 2 * (261 + 4 * extraBits), load64(w, lengths + 8));
  }
}

/** The symbols, the different ones, and each frequency times its logarithm */
export function sums(d: D, w: Uint8Array, from: Early, len: Int<32, 256>): [u32, u32, u32] {
  requires(w.length >= WORK);
  let total = all(d, 0),
    timesLog = total,
    unused = all16(d, 0);
  for (let i = 0; i < len; i += 16) {
    const both = halves(d, w, from + 2 * i);
    timesLog = add(timesLog, mulAdd16(both, log2OfHalves(d, both)));
    total = add(total, mulAdd16(both, all16(d, 1)));
    unused = add(unused, eq(both, all16(d, 0)));
  }
  return [sum(total), (len + sum(mulAdd16(unused, all16(d, 1)))) >>> 0, sum(timesLog)];
}

const INDICES = LOCAL;
/** Two groups late */
const WORDS = INDICES + 34 * 32;
const PLACES = WORDS + 34 * 32;
type Group = Int<0, 33>;

const REACH = 2048 + 4 * 65536;

function lookUp(d: D, w: Uint8Array, codes: Uint8Array, from: Int<0, 2048>, indices: Int<0, 65536>): u32x8 {
  "use inline";
  requires(w.length >= WORK && codes.length >= REACH);
  const at = (k: Int<0, 7>): u32x8 => loadSplat32(d, codes, from + 4 * load16(w, indices + 4 * k));
  const first = blend32(d, blend32(d, blend32(d, at(0), at(1), 2), at(2), 4), at(3), 8);
  return blend32(d, blend32(d, blend32(d, blend32(d, first, at(4), 16), at(5), 32), at(6), 64), at(7), 128);
}

/** The bits of each pair of tokens, from the top, and how many they are */
function joined(d: D, first: u32x8, second: u32x8, tokens: u32x8): [u64x4, u64x4] {
  "use inline";
  const zero = all(d, 0);
  const firstLens = and(first, all(d, 31)),
    secondLens = and(second, all(d, 31));
  const both = add(firstLens, secondLens);
  const a = xor(first, firstLens),
    b = or(xor(second, secondLens), shl(shr(tokens, 10), 19));
  const odd = or(as64(blend32(d, zero, b, 0xaa)), shrEach64(d, as64(blend32(d, zero, a, 0xaa)), shr(as64(secondLens), 32)));
  const even = or(shl(as64(b), 32), shrEach64(d, shl(as64(a), 32), as64(blend32(d, secondLens, zero, 0xaa))));
  return [or(odd, shrEach64(d, even, shr(as64(both), 32))), sum8(as8(both))];
}

class Written {
  /** The latest bits, from the top */
  held: u64 = 0n;
  position: usize = 0;
}

/** False, and it has not moved on, unless each pair of tokens takes 7 to 57 bits. Stores start no later than at `last`. */
function writeGroups(d: D, w: Uint8Array, tokens: Lasting<u32[]>, groups: Int<1, 32>, codes: Early, out: Uint8Array, so: Written): boolean {
  "use inline";
  requires(w.length >= WORK);
  check(8 * groups <= tokens.length && out.length >= 8);
  const last = Math.min(out.length - 8, 0x7fffffff);
  for (let i = 0; i < groups; i++) {
    const some = loadU32s(d, tokens, 8 * i);
    store(w, INDICES + 32 * i, or(and(some, all(d, 511)), and(shr(some, 7), all(d, 0xffff0000))));
  }
  const limit = all(d, last);
  for (let i = 0; i < 2; i++) {
    store(w, INDICES + 32 * (groups + i), all(d, 0));
    store(w, WORDS + 32 * i, all(d, 0));
    store(w, PLACES + 32 * i, splat64(d, u64(Math.min(last, Math.trunc(so.position / 8)))));
  }
  const put = (group: Group): void => {
    "use inline";
    for (let i = 0; i < 32; i += 8) {
      const place = load32(w, PLACES + 32 * group + i);
      check(isInside(place, out.length - 7));
      store64(out, place, load64(w, WORDS + 32 * group + i));
    }
  };
  let longest = splat8(d, 0),
    before = splat64(d, so.held),
    end = splat64(d, u64(so.position));
  const both = partOf(w, codes, REACH);
  let [bits, lens] = joined(d, lookUp(d, w, both, 0, INDICES), lookUp(d, w, both, 2048, INDICES + 2), loadU32s(d, tokens, 0));
  let first = lookUp(d, w, both, 0, INDICES + 32),
    second = lookUp(d, w, both, 2048, INDICES + 34);
  const turn = join(d, u32x4(6, 7, 0, 1), u32x4(2, 3, 4, 5));
  // A group is at each stage, or the processor runs out of registers for what waits.
  for (let group = 0; group < groups; group++) {
    longest = max8(longest, sub(as8(lens), as8(splat64(d, 7n))));
    let ends = add(lens, as64(slide(splat8(d, 0), as8(lens), 8)));
    ends = add(ends, as64(blocksBefore(all(d, 0), pick32(as32(ends), 2, 3, 2, 3))));
    const starts = add(end, sub(ends, lens));
    end = add(end, as64(pick32(as32(oddBlocks(ends, ends)), 2, 3, 2, 3)));
    // A shift by 64 leaves nothing.
    const room = sub(splat64(d, 64n), and(starts, splat64(d, 7n)));
    const rotated = permute32(d, as32(bits), turn);
    const previous = as64(blend32(d, rotated, as32(before), 3));
    store(w, WORDS + 32 * (group + 2), or(shrEach64(d, bits, sub(room, lens)), shrEach64(d, previous, room)));
    store(w, PLACES + 32 * (group + 2), min32(as32(shr(starts, 3)), limit));
    before = as64(rotated);
    [bits, lens] = joined(d, first, second, loadU32s(d, tokens, 8 * Math.min(group + 1, groups - 1)));
    first = lookUp(d, w, both, 0, INDICES + 32 * (group + 2));
    second = lookUp(d, w, both, 2048, INDICES + 32 * (group + 2) + 2);
    put(group);
  }
  if (!isZero(gtSigned(as32(longest), all(d, 57 - 7)))) return false;
  put(groups);
  put(groups + 1);
  so.held = lane(low(before), 0);
  so.position = int(lane(low(end), 0));
  return true;
}

/** With the end of the block. How many bytes it fills, or -1 */
export function write(d: D, w: Uint8Array, tokens: Lasting<u32[]>, codes: Early, out: Uint8Array, state: Bits): int {
  "use noinline";
  requires(w.length >= WORK);
  if (out.length < 8) return -1;
  const so = new Written();
  so.held = wrapU64(wrapU64(state.value << 1n) << u64(63 - state.count));
  so.position = state.count;
  store64(out, 0, state.value);
  const last = Math.min(out.length - 8, 0x7fffffff);
  const bitsOf = (token: u32): [u64, Int<0, 62>] => {
    "use inline";
    const first = load32(w, codes + 4 * (token & 511)),
      second = load32(w, codes + 2048 + 4 * (token >>> 23));
    const top = wrapU64(u64(((second & ~31) | ((token >>> 10) << 19)) >>> 0) << 32n);
    return [(wrapU64(u64((first & ~31) >>> 0) << 32n) >> u64(second & 31)) | top, (first & 31) + (second & 31)];
  };
  const put = (bits: u64, len: Int<0, 62>): void => {
    "use inline";
    so.held = (so.held >> u64(len)) | bits;
    store64(out, Math.min(Math.trunc(so.position / 8), last), so.held >> u64((0 - len - (so.position & 7)) & 63));
    so.position += len;
  };
  for (let at = 0; at < tokens.length && Math.trunc(so.position / 8) <= last;) {
    const some = Math.min(8 * 32, tokens.length - at);
    if (some >= 8 && writeGroups(d, w, subarray(tokens, at, at + some), some >> 3, codes, out, so)) {
      at += some & ~7;
      continue;
    }
    const stop = at + some;
    for (; at + 2 <= stop; at += 2) {
      const [bits, len] = bitsOf(tokens[at]),
        [next, nextLen] = bitsOf(tokens[at + 1]);
      if (len + nextLen <= 57) put((bits >> u64(nextLen)) | next, len + nextLen);
      else {
        put(bits, len);
        put(next, nextLen);
      }
    }
    if (at < stop) {
      const [bits, len] = bitsOf(tokens[at++]);
      put(bits, len);
    }
  }
  if (Math.trunc(so.position / 8) > last) return -1;
  const end = load32(w, codes + 4096);
  put(wrapU64(u64((end & ~31) >>> 0) << 32n), end & 31);
  state.count = so.position & 7;
  state.value = (so.held >> 1n) >> u64(63 - state.count);
  return Math.trunc(so.position / 8);
}
