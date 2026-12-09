"use dough";
// Finds words of the static dictionary in the input
import { add, and, bitOf, ctz64, eq, equalBits, gtSigned, int, load, load16, load32, load64, or, popcount64, requires, shr } from "dough";
import { splat8, store, store64, u64, wrapU64, xor } from "dough";
import { all16, bitsOfMask16, halves, lowest } from "../lanes.ts";
import type { D } from "../lanes.ts";
import { ALIKE, ALLOWED, BATCH, BOUNDS, CHANGES, LOCAL, OFFSETS, OMIT_LAST, PACKED, POSSIBLE, PREFIXES, RANKS } from "./layout.ts";
import { SIZE_BITS, SPELLINGS, STARTS, SUFFIXES, TAGS, TRANSFORMS, WORDS, WORK } from "./layout.ts";

const PLACES = LOCAL;
const STARTING = PLACES + 128;
export const FOUND = LOCAL;
export const MAX_WORDS = 63;
const GROUP = 16;

function hashOf(four: u32): Int<0, 131071> {
  "use inline";
  return Math.imul(four, 0x1e35a7bd) >>> 15;
}

/** A bit for each word that may match, above the index of the first */
function alike(d: D, c: Uint8Array, eight: u64): u64 {
  "use inline";
  requires(c.length >= WORDS);
  const hash = hashOf(int(eight & 0xffffffffn));
  const before = load64(c, STARTS + 8 * (hash >> 6)) & wrapU64(wrapU64(1n << u64(hash & 63)) - 1n);
  const rank = (load16(c, RANKS + 2 * (hash >> 6)) + popcount64(before)) & 16383;
  let start = load16(c, BOUNDS + 2 * rank);
  const end = load16(c, BOUNDS + 2 * rank + 2);
  const tag = (unused: u64): u16x16 => all16(d, int(wrapU64(wrapU64(eight << unused) * 0x1fe35a7bd3579bd3n) >> 50n));
  const four = tag(32n),
    five = tag(24n),
    six = tag(16n),
    seven = tag(8n),
    all = tag(0n);
  const group = (at: Int<0, 70000>): u64 => {
    "use inline";
    const some = shr(halves(d, c, TAGS + 2 * (at & 32767)), 2);
    return u64(bitsOfMask16(or(or(or(eq(some, four), eq(some, five)), or(eq(some, six), eq(some, seven))), eq(some, all))));
  };
  let bits = group(start);
  if (end - start > GROUP) {
    while (bits === 0n && end - start > 3 * GROUP) {
      start = (start + GROUP) & 0xffff;
      bits = group(start);
    }
    bits |= wrapU64(group(start + GROUP) << 16n) | wrapU64(group(start + 2 * GROUP) << 32n);
  }
  return wrapU64((bits & wrapU64(wrapU64(1n << u64(Math.min((end - start) >>> 0, 48))) - 1n)) << 16n) | u64(start);
}

/** A bit for each of `""`, `" "`, `"."`, `"e "`, `"s "`, `", "`, `" the "` and `".com/"`, if a word may start after it */
function markPrefixes(d: D, w: Uint8Array, bytes: Uint8Array): void {
  "use inline";
  requires(w.length >= WORK && bytes.length >= 136);
  for (const i of [0, 32] as const) {
    const is = (at: Int<0, 4>, letter: u8): u8x32 => eq(load(d, bytes, i + at), splat8(d, letter));
    const bit = (mask: u8x32, value: u8): u8x32 => and(mask, splat8(d, value));
    const start = (at: Int<0, 5>): u8x32 => load(d, w, STARTING + i + at);
    const one = or(bit(is(0, 32), 2), bit(is(0, 46), 4)),
      two = or(or(bit(is(0, 101), 8), bit(is(0, 115), 16)), bit(is(0, 44), 32));
    const the = and(and(and(is(0, 32), is(1, 116)), and(is(2, 104), is(3, 101))), is(4, 32)),
      com = and(and(and(is(0, 46), is(1, 99)), and(is(2, 111), is(3, 109))), is(4, 47));
    const short = or(bit(start(0), 1), and(start(1), one));
    store(w, PREFIXES + i, or(or(short, and(and(start(2), is(1, 32)), two)), and(start(5), or(bit(the, 64), bit(com, 128)))));
  }
}

/** At the positions that have a bit in `wanted` */
export function findPrefixes(d: D, w: Uint8Array, c: Uint8Array, bytes: Uint8Array, wanted: u64): void {
  "use inline";
  requires(w.length >= WORK && c.length >= WORDS && bytes.length >= 136);
  let count: Int<0, 127> = 0;
  const lookAt = (at: Int<0, 65>): void => {
    "use inline";
    const hash = hashOf(load32(bytes, at));
    w[PLACES + count] = at;
    count = (count + ((load32(c, STARTS + 4 * (hash >> 5)) >>> hash) & 1)) & 127;
  };
  for (let left = wanted; left !== 0n; left &= wrapU64(left - 1n)) lookAt(ctz64(left));
  lookAt(BATCH);
  lookAt(BATCH + 1);
  for (const i of [0, 32, 64] as const) store(w, STARTING + i, splat8(d, 0));
  for (let i = 0; i < count; i++) {
    const at = w[PLACES + i] & 127;
    const some = alike(d, c, load64(bytes, at));
    store64(w, ALIKE + 8 * at, some);
    w[STARTING + at] = (bitOf(some < 0x10000n) - 1) & 255;
  }
  markPrefixes(d, w, bytes);
}

/** Lists the address above the length of the word, and the length in the input, of those longer than `longest`. How many */
export function findWords(d: D, w: Uint8Array, c: Uint8Array, near: Uint8Array, at: Int<0, 63>, longest: u32): Int<0, 63> {
  "use inline";
  requires(w.length >= WORK && c.length >= WORDS && near.length >= 48);
  let count: Int<0, 63> = 0;
  for (let prefixes: u8 = w[PREFIXES + at]; prefixes !== 0; prefixes &= prefixes - 1) {
    const prefix = lowest(prefixes) & 7;
    const skipped = (0x55222110 >>> (4 * prefix)) & 7;
    const text = load(d, near, skipped),
      some = load64(w, ALIKE + 8 * (at + skipped));
    const first = int(some & 0xffffn);
    for (let bits = some >> 16n; bits !== 0n; bits &= wrapU64(bits - 1n)) {
      const index = (first + ctz64(bits)) & 32767;
      const word = load16(c, PACKED + 2 * index),
        kind = load16(c, TAGS + 2 * index) & 3;
      const length = word & 31;
      const found = (transform: u8, total: u8, isValid: Int<0, 1>): void => {
        "use inline";
        const address = ((word >> 5) + (transform << c[SIZE_BITS + length])) << 5;
        store64(w, FOUND + 8 * count, u64((address | length) >>> 0) | wrapU64(u64(total) << 32n));
        count = Math.min(count + (isValid & bitOf(total > longest)), MAX_WORDS);
      };
      const spelling = load(d, c, SPELLINGS + (load32(c, OFFSETS + 4 * length) & 131071) + length * (word >> 5));
      const isLower = gtSigned(add(spelling, splat8(d, 127 - 122)), splat8(d, 127 - 26));
      const spelled = xor(spelling, and(isLower, load(d, c, CHANGES + 32 * kind)));
      const matched = ctz64(wrapU64(equalBits(spelled, text) + 1n));
      if (matched >= length) {
        const after = load64(near, skipped + length);
        const possible = (i: Int<0, 3>): u64 => load64(c, POSSIBLE + 1024 * i + 8 * int((after >> u64(8 * i)) & 127n));
        let suffixes = load64(c, ALLOWED + 32 * prefix + 8 * kind) & possible(0) & possible(1) & possible(2) & possible(3);
        for (; suffixes !== 0n; suffixes &= wrapU64(suffixes - 1n)) {
          const suffix = ctz64(suffixes) & 63;
          const added = c[SUFFIXES + 16 * suffix + 8] & 15;
          const isThere = wrapU64(after << u64((64 - 8 * added) & 63)) === load64(c, SUFFIXES + 16 * suffix);
          found(c[TRANSFORMS + 256 * prefix + 64 * kind + suffix], skipped + length + added, bitOf(isThere) | bitOf(added === 0));
        }
      } else {
        const omitted = length - matched,
          isPlain = bitOf(prefix + kind === 0);
        found(c[OMIT_LAST + Math.min(omitted, 9)], matched, isPlain & bitOf(omitted <= 9));
        if (omitted === 1 && load32(near, skipped + matched) === 0x20676e69) found(c[OMIT_LAST + 10], matched + 4, isPlain);
      }
    }
  }
  return count;
}
