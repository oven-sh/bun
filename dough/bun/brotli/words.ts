"use dough";
"use on demand";
// Finds words of the dictionary in the input
import {
  check,
  ctz64,
  equalBits,
  gt,
  int,
  load,
  load16,
  load32,
  load64,
  requires,
  simd128,
  splat8,
  store,
  store32,
  storeLatin1,
  sub,
} from "dough";
import { topBits, u64, wrapU64, xor } from "dough";
import type { Place } from "../lz/packer.ts";
import { HAS_WORDS, MARKS, THOROUGH, WORDS } from "../lz/thorough.ts";
import { allTransforms, INDEX_BITS, OFFSETS, TRANSFORMS, WORDS as SPELLING } from "./dictionary.ts";

const HASH_BITS = 15;
const PREFIXES = ["", " ", ".", "e ", "s ", ", ", " the ", ".com/"];

const enum Case {
  Same,
  UpperFirst,
  UpperAll,
}

let spelling = new Uint8Array(0);
/** By the hash of the first four letters: whether there are words, and where they start in `entries`, which have the length, the index and the next two letters */
let known = new Uint8Array(0);
let starts = new Uint16Array(0);
let entries = new Uint32Array(0);
/** Of a word that is cut short */
const LEAST_LEFT = 6;
/** By prefix and case, a bit for each suffix that there is a transform for, and by suffix its number */
const allowed: Inline<BigUint64Array, 32> = new BigUint64Array(32);
const numbers: Inline<Uint8Array, 2048> = new Uint8Array(2048);
/** For each of the first two bytes, a bit for each suffix that it does not rule out */
const possible: Inline<BigUint64Array, 256> = new BigUint64Array(256);
const suffixes: Inline<BigUint64Array, 64> = new BigUint64Array(64);
const suffixLengths: Inline<Uint8Array, 64> = new Uint8Array(64);
/** In the highest bytes */
const prefixes: Inline<BigUint64Array, 8> = new BigUint64Array(8);
const prefixLengths: Inline<Uint8Array, 8> = new Uint8Array(8);
/** For the byte in front, a bit for each prefix that ends with it */
const endingWith: Inline<Uint8Array, 256> = new Uint8Array(256);
/** By how much is left out at the end */
const omitting: Inline<Uint8Array, 16> = new Uint8Array(16);
let ing: u8 = 0;

/** With a bit more than is needed for `starts` */
function hashOf(four: u32): u16 {
  return Math.imul(four | 0x20202020, 0x1e35a7bd) >>> (31 - HASH_BITS);
}

function prepareAffixes(): void {
  const all = allTransforms();
  let count = 0;
  endingWith.fill(1);
  for (const [i, prefix] of PREFIXES.entries()) {
    prefixLengths[i] = prefix.length;
    for (let k = 0; k < prefix.length; k++) prefixes[i] |= wrapU64(u64(prefix.charCodeAt(k)) << u64(8 * (8 - prefix.length + k)));
    if (i > 0) endingWith[prefix.charCodeAt(prefix.length - 1)] |= 1 << i;
  }
  for (let i = 0; i < TRANSFORMS; i++) {
    const [before, after, skipped, omitted, upper] = [
      all[32 * i + 16],
      all[32 * i + 17],
      all[32 * i + 18],
      all[32 * i + 19],
      all[32 * i + 20],
    ];
    if (omitted > 0 && skipped === 0 && after === 0) omitting[omitted] = i;
    if (omitted > 0 && after > 0) ing = i;
    let prefix = 0;
    while (
      prefix < 8 &&
      (prefixLengths[prefix] !== before || prefixes[prefix] !== wrapU64(load64(all, 32 * i) << u64((64 - 8 * before) & 63)))
    )
      prefix++;
    if (omitted > 0 || prefix === 8) continue;
    const text = load64(all, 32 * i + 8);
    let suffix = 0;
    while (suffix < count && suffixes[suffix] !== text) suffix++;
    if (suffix === count) {
      suffixes[count] = text;
      suffixLengths[count++] = after;
      for (let k = 0; k < 256; k++)
        if (k >> 7 >= after || all[32 * i + 8 + (k >> 7)] === (k & 127)) possible[k] |= wrapU64(1n << u64(suffix));
    }
    const group = 4 * prefix + (upper === 0 ? Case.Same : upper === 1 ? Case.UpperFirst : Case.UpperAll);
    allowed[group] |= wrapU64(1n << u64(suffix));
    numbers[64 * group + suffix] = i;
  }
}

function prepare(): void {
  prepareAffixes();
  spelling = new Uint8Array(SPELLING.length);
  storeLatin1(spelling, 0, SPELLING);
  starts = new Uint16Array((1 << HASH_BITS) + 2);
  entries = new Uint32Array(13504);
  known = new Uint8Array(1 << (HASH_BITS - 2));
  for (const isCounting of [true, false]) {
    for (let length = 4; length <= 24; length++) {
      for (let index = 0; index < 1 << INDEX_BITS[length]; index++) {
        const at = OFFSETS[length] + length * index;
        const hash = hashOf(load32(spelling, at));
        known[hash >> 3] |= 1 << (hash & 7);
        if (isCounting) starts[(hash >> 1) + 2]++;
        else entries[starts[(hash >> 1) + 1]++] = (length | (index << 5) | ((load16(spelling, at + 4) | 0x2020) << 16)) >>> 0;
      }
    }
    for (let i = 2; isCounting && i < starts.length; i++) starts[i] += starts[i - 1];
  }
}

/** Of those that come out alike the one with the lowest address is kept, and of too many the longest */
function note(room: Uint8Array, at: Int<0, 8704>, total: Int<0, 63>, length: Int<0, 31>, address: Int<0, 0x1fffff>): void {
  requires(room.length >= THOROUGH);
  const list = WORDS + 16 * at;
  if (room[MARKS + 4 * at] < HAS_WORDS) store(room, list, splat8(simd128(), 0));
  room[MARKS + 4 * at] |= HAS_WORDS;
  const it = (total | (length << 6) | (address << 11)) >>> 0;
  let shortest = 0;
  for (let i = 0; i < 4; i++) {
    const other = load32(room, list + 4 * i);
    if (other === 0 || (other & 63) === total) return store32(room, list + 4 * i, other === 0 ? it : Math.min(it, other));
    if ((other & 63) < (load32(room, list + 4 * shortest) & 63)) shortest = i;
  }
  if ((load32(room, list + 4 * shortest) & 63) < total) store32(room, list + 4 * shortest, it);
}

function lookUp(room: Uint8Array, bytes: Uint8Array, from: Place, at: Int<8, 8704>, limit: Place, first: u16, end: u16): void {
  "use noinline";
  requires(room.length >= THOROUGH && at + 48 <= bytes.length);
  const small = simd128();
  const low = load(small, bytes, at),
    high = load(small, bytes, at + 16);
  const before = load64(bytes, at - 8);
  const all = spelling;
  const next = (load16(bytes, at + 4) | 0x2020) << 16;
  for (let i = first; i < end; i++) {
    const length = entries[i] & 31,
      index = (entries[i] >> 5) & 2047;
    if (((entries[i] ^ next) & (length > 5 ? 0xffff0000 : length > 4 ? 0xff0000 : 0)) !== 0) continue;
    const place = OFFSETS[length] + length * index;
    check(place + 32 <= all.length);
    const one = load(small, all, place),
      other = load(small, all, place + 16);
    const both = (a: u64, b: u64): u64 => a | wrapU64(b << 16n);
    const same = both(equalBits(one, low), equalBits(other, high));
    const address = (transform: u8): Int<0, 0x1fffff> => (index + (transform << (INDEX_BITS[length] & 15))) & 0x1fffff;
    let how = Case.Same,
      matched = ctz64(same ^ 0xffffffffffffffffn);
    if (matched === 0) {
      const lower = (v: u8x16): u64 => topBits(gt(splat8(small, 26), sub(v, splat8(small, 97))));
      const letters = both(lower(one), lower(other));
      const raised = both(equalBits(xor(one, low), splat8(small, 32)), equalBits(xor(other, high), splat8(small, 32))) & letters;
      if ((raised & 1n) === 0n) continue;
      const plain = (letters | both(topBits(one), topBits(other))) ^ 0xffffffffffffffffn;
      how = (raised & 14n) === 0n ? Case.UpperFirst : Case.UpperAll;
      matched = ctz64((how === Case.UpperFirst ? same | 1n : raised | (same & plain)) ^ 0xffffffffffffffffn);
    }
    if (matched < length) {
      if (how !== Case.Same || matched < 4) continue;
      if (length - matched <= 9 && matched >= LEAST_LEFT && at + matched <= limit)
        note(room, at, matched, length, address(omitting[length - matched]));
      if (length - matched === 1 && load32(bytes, at + matched) === 0x20676e69 && at + matched + 4 <= limit)
        note(room, at, matched + 4, length, address(ing));
      continue;
    }
    const after = load64(bytes, at + length);
    const fitting = possible[int(after & 127n)] & possible[128 + int((after >> 8n) & 127n)];
    for (let some = endingWith[int(before >> 56n)]; some !== 0; some &= some - 1) {
      const prefix = ctz64(u64(some)) & 7;
      const skipped = prefixLengths[prefix] & 7;
      if (at - skipped < from || (skipped > 1 && (before ^ prefixes[prefix]) >> u64((64 - 8 * skipped) & 63) !== 0n)) continue;
      for (let left = fitting & allowed[4 * prefix + how]; left !== 0n; left &= left - 1n) {
        const suffix = ctz64(left) & 63;
        const added = suffixLengths[suffix] & 15;
        const isThere = added === 0 || wrapU64((after ^ suffixes[suffix]) << u64((64 - 8 * added) & 63)) === 0n;
        if (isThere && at + length + added <= limit)
          note(room, at - skipped, skipped + length + added, length, address(numbers[64 * (4 * prefix + how) + suffix]));
      }
    }
  }
}

/** Where no match is as long as `enough` */
export function findWords(room: Uint8Array, bytes: Uint8Array, from: Place, last: Place, limit: Place, enough: int): void {
  if (entries.length === 0) prepare();
  const all = starts,
    bits = known;
  check(room.length >= THOROUGH && last + 48 <= bytes.length && all.length >= 32770 && bits.length >= 8192);
  for (let at = Math.max(from, 8); at < last; at++) {
    if (room[MARKS + 4 * at + 1] >= enough) continue;
    const hash = hashOf(load32(bytes, at));
    if (((bits[hash >> 3] >> (hash & 7)) & 1) !== 0) lookUp(room, bytes, from, at, limit, all[hash >> 1], all[(hash >> 1) + 1]);
  }
}
