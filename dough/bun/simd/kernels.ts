"use dough";
// What highway_strings.cpp has. A search gives the length if it finds nothing.
import { and, clz64, ctz64, eq, gt, load, loadPart, or, popcount64, shr, shuffle, simd128, splat8, store32, store64, sub } from "dough";
import { as16, as8, topBits, u64, wrapU64 } from "dough";

type Has = (v: u8x16) => u8x16;
const ALL = 0xffffffffffffffffn;
const splat = (c: u8): u8x16 => splat8(simd128(), c);
const isOutside = (v: u8x16, first: u8, last: u8): u8x16 => gt(sub(v, splat(first)), splat((last - first) & 255));

/** A bit for each of the 64 bytes from `at` on that there are */
function presentBits(text: Uint8Array, at: int): u64 {
  "use inline";
  return text.length - at >= 64 ? ALL : wrapU64(1n << u64((text.length - at) & 63)) - 1n;
}

function lastBits(text: Uint8Array, at: int, has: Has): u64 {
  let bits: u64 = 0n;
  for (let k = 0; k < 64 && at + k < text.length; k += 16)
    bits |= wrapU64(topBits(has(loadPart(simd128(), text, at + k, Math.min(text.length - at - k, 16)))) << u64(k));
  return bits & presentBits(text, at);
}

/** A bit for each of the 64 bytes from `at` on for which `has` sets the top bit */
function bitsAt(text: Uint8Array, at: usize, has: Has): u64 {
  "use inline";
  if (at + 64 > text.length) return lastBits(text, at, has);
  const part = (k: u8): u64 => wrapU64(topBits(has(load(simd128(), text, at + k))) << u64(k));
  return part(0) | part(16) | part(32) | part(48);
}

function first(text: Uint8Array, wanted: (at: usize) => u64): usize {
  "use inline";
  for (let at = 0; at < text.length; at += 64) {
    const bits = wanted(at);
    if (bits !== 0n) return at + ctz64(bits);
  }
  return text.length;
}

function last(text: Uint8Array, has: Has): usize {
  "use inline";
  for (let at = text.length - (text.length & 63); at >= 0; at -= 64) {
    const bits = bitsAt(text, at, has);
    if (bits !== 0n) return at + 63 - clz64(bits);
  }
  return text.length;
}

function isAnyOf(v: u8x16, set: Uint8Array): u8x16 {
  let found = splat(0);
  for (const c of set) found = or(found, eq(v, splat(c)));
  return found;
}

export const indexOfByte = (text: Uint8Array, c: u8): usize => first(text, at => bitsAt(text, at, v => eq(v, splat(c))));
export const lastIndexOfByte = (text: Uint8Array, c: u8): usize => last(text, v => eq(v, splat(c)));
export const indexOfAny = (text: Uint8Array, set: Uint8Array): usize => first(text, at => bitsAt(text, at, v => isAnyOf(v, set)));
export const lastIndexOfAny = (text: Uint8Array, set: Uint8Array): usize => last(text, v => isAnyOf(v, set));
export const lastIndexOfSlashOrDot = (path: Uint8Array): usize => last(path, v => eq(or(v, splat(1)), splat(47)));

export function indexOfOtherByte(text: Uint8Array, c: u8): usize {
  return first(text, at => (bitsAt(text, at, v => eq(v, splat(c))) ^ ALL) & presentBits(text, at));
}

export function countOfByte(text: Uint8Array, c: u8): usize {
  let count = 0;
  for (let at = 0; at < text.length; at += 64) count += popcount64(bitsAt(text, at, v => eq(v, splat(c))));
  return count;
}

function isUntidyPart(path: Uint8Array, at: usize): boolean {
  const endsAt = (i: usize): boolean => i === path.length || path[i] === 47;
  if (at >= path.length) return false;
  return path[at] === 47 || (path[at] === 46 && (endsAt(at + 1) || (path[at + 1] === 46 && endsAt(at + 2))));
}

/** A slash before another one, `.` or `..` */
export function indexOfUntidySlash(path: Uint8Array, orNonAscii: boolean): usize {
  return first(path, at => {
    let found: u64 = orNonAscii ? bitsAt(path, at, v => v) : 0n;
    const suspects = bitsAt(path, at, v => eq(v, splat(47))) & bitsAt(path, at + 1, v => eq(or(v, splat(1)), splat(47)));
    for (let bits = suspects; bits !== 0n; bits &= wrapU64(bits - 1n))
      if (isUntidyPart(path, at + ctz64(bits) + 1)) found |= bits ^ (bits & wrapU64(bits - 1n));
    return found;
  });
}

/** `set` has 16 rows and 16 columns. A byte is a member if its row and its column share a bit. */
export function setPrefixLength(text: Uint8Array, set: Uint8Array): usize {
  const rows = load(simd128(), set, 0);
  const columns = load(simd128(), set, 16);
  const rowOf = (v: u8x16): u8x16 => shuffle(rows, and(as8(shr(as16(v), 4)), splat(15)));
  return first(text, at => bitsAt(text, at, v => eq(and(rowOf(v), shuffle(columns, and(v, splat(15)))), splat(0))));
}

const endsName = (v: u8x16): u8x16 =>
  and(and(isOutside(or(v, splat(32)), 97, 122), isOutside(v, 48, 57)), and(isOutside(v, 95, 95), isOutside(v, 36, 36)));
const endsBlanks = (v: u8x16): u8x16 => and(isOutside(v, 32, 32), isOutside(v, 9, 9));
const mattersInString = (v: u8x16): u8x16 =>
  or(or(or(eq(v, splat(34)), eq(v, splat(39))), or(eq(v, splat(96)), eq(v, splat(36)))), or(eq(v, splat(92)), isOutside(v, 32, 127)));

/** Three bitmaps, `plane` bytes apart: what ends a name, what ends blanks, what matters in a string. The end of the text does all that. */
export function runStops(text: Uint8Array, out: Uint8Array, plane: usize): void {
  for (let at = 0; at < text.length; at += 64) {
    const beyond = presentBits(text, at) ^ ALL;
    store64(out, at >> 3, bitsAt(text, at, endsName) | beyond);
    store64(out, plane + (at >> 3), bitsAt(text, at, endsBlanks) | beyond);
    store64(out, 2 * plane + (at >> 3), bitsAt(text, at, mattersInString) | beyond);
  }
}

/** Four bytes for the place after each line feed. It returns how many there are. */
export function lineStarts(text: Uint8Array, out: Uint8Array): usize {
  let count = 0;
  for (let at = 0; at < text.length; at += 64) {
    for (let bits = bitsAt(text, at, v => eq(v, splat(10))); bits !== 0n; bits &= wrapU64(bits - 1n))
      store32(out, 4 * count++, (at + ctz64(bits) + 1) >>> 0);
  }
  return count;
}

const isOdd = (v: u8x16): u8x16 =>
  or(eq(v, splat(92)), and(and(isOutside(v, 32, 126), isOutside(v, 9, 10)), isOutside(v, 13, 13)));

/** A bit for each 64 bytes with a backslash, or with what is neither printable nor white space */
export function oddBlocks(text: Uint8Array, out: Uint8Array): void {
  for (let from = 0; from < text.length; from += 4096) {
    let word: u64 = 0n;
    for (let i = 0; i < 64 && from + i * 64 < text.length; i++)
      if (bitsAt(text, from + i * 64, isOdd) !== 0n) word |= wrapU64(1n << u64(i));
    store64(out, Math.trunc(from / 512), word);
  }
}

export function byteBits(text: Uint8Array, c: u8, out: Uint8Array): void {
  for (let at = 0; at < text.length; at += 64) store64(out, at >> 3, bitsAt(text, at, v => eq(v, splat(c))));
}
