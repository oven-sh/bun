// From highway_strings.cpp. The searches say -1 if there is nothing.
import { and, ch, clz64, ctz64, eq, equalBits, load, loadPart, or, popcount64, simd128, simd512, splat8, topBits } from "dough";
import type { Cpu } from "dough";

const SLASH = ch("/");
const DOT = ch(".");

/** Whether the part of `path` that starts at `start` is empty, "." or "..". */
function isUntidyPartAt(path: Uint8Array, start: usize): boolean {
  if (path[start] !== DOT) return path[start] === SLASH;
  if (start + 1 === path.length || path[start + 1] === SLASH) return true;
  return path[start + 1] === DOT && (start + 2 === path.length || path[start + 2] === SLASH);
}

/** The first slash in front of a part that is empty, "." or "..". */
export function indexOfUntidySlash<S extends Exact<boolean>>(path: Uint8Array, stopsAtNonAscii: S): int {
  "use inline";
  const d = simd512();
  return d !== null ? untidyByMasks(d, path, stopsAtNonAscii) : untidyByBlocks(path, stopsAtNonAscii);
}

/** The last byte of a block is the first of the next one. */
function untidyByMasks<S extends Exact<boolean>>(d: Cpu<512>, path: Uint8Array, stopsAtNonAscii: S): int {
  for (let at = 0; ; at += 63) {
    const bytes = loadPart(d, path, at, Math.min(path.length - at, 64));
    const suspects = equalBits(bytes, splat8(d, SLASH)) & (equalBits(or(bytes, splat8(d, 1)), splat8(d, SLASH)) >> 1n);
    for (let bits = stopsAtNonAscii ? suspects | topBits(bytes) : suspects; bits !== 0n; bits &= bits - 1n) {
      const found = at + ctz64(bits);
      if (path[found] !== SLASH || isUntidyPartAt(path, found + 1)) return found;
    }
    if (at + 64 >= path.length) return -1;
  }
}

function untidyByBlocks(path: Uint8Array, stopsAtNonAscii: boolean): int {
  const d = simd128();
  const last = path.length - d.bytes - 1;
  if (last < 0) {
    for (let at = 0; at < path.length; at++) {
      if (stopsAtNonAscii && path[at] >= 0x80) return at;
      if (path[at] === SLASH && at + 1 < path.length && isUntidyPartAt(path, at + 1)) return at;
    }
    return -1;
  }
  // The last block ends with the path, so it may overlap the one before it.
  for (let at = 0; ; at = Math.min(at + d.bytes, last)) {
    const bytes = load(d, path, at);
    // A dot is a slash without its lowest bit.
    const suspects = and(eq(bytes, splat8(d, SLASH)), eq(or(load(d, path, at + 1), splat8(d, 1)), splat8(d, SLASH)));
    for (let bits = topBits(stopsAtNonAscii ? or(suspects, bytes) : suspects); bits !== 0n; bits &= bits - 1n) {
      const found = at + ctz64(bits);
      if (path[found] !== SLASH || isUntidyPartAt(path, found + 1)) return found;
    }
    if (at === last) return stopsAtNonAscii && path[path.length - 1] >= 0x80 ? path.length - 1 : -1;
  }
}

/** Where the next slash or `separator` is, or the end. */
export function endOfPart(path: Uint8Array, from: usize, separator: u8): usize {
  "use inline";
  const d = simd128();
  let at = from;
  for (; at + d.bytes <= path.length; at += d.bytes) {
    const bytes = load(d, path, at);
    const found = topBits(or(eq(bytes, splat8(d, SLASH)), eq(bytes, splat8(d, separator))));
    if (found !== 0n) return at + ctz64(found);
  }
  while (at < path.length && path[at] !== SLASH && path[at] !== separator) at++;
  return at;
}

function lastIndexOfEither(text: Uint8Array, a: u8, b: u8): int {
  "use inline";
  const d = simd128();
  let end = text.length;
  for (; end >= d.bytes; end -= d.bytes) {
    const bytes = load(d, text, end - d.bytes);
    const found = topBits(or(eq(bytes, splat8(d, a)), eq(bytes, splat8(d, b))));
    if (found !== 0n) return end - d.bytes + 63 - clz64(found);
  }
  while (end-- > 0) if (text[end] === a || text[end] === b) return end;
  return -1;
}

export const lastIndexOfSlash = (path: Uint8Array): int => lastIndexOfEither(path, SLASH, SLASH);
export const lastIndexOfSlashOrDot = (path: Uint8Array): int => lastIndexOfEither(path, SLASH, DOT);

export function commonPrefixLength(a: Uint8Array, b: Uint8Array): usize {
  const d = simd128();
  let at = 0;
  for (; at + d.bytes <= a.length && at + d.bytes <= b.length; at += d.bytes) {
    const differ = equalBits(load(d, a, at), load(d, b, at)) ^ 0xffffn;
    if (differ !== 0n) return at + ctz64(differ);
  }
  while (at < a.length && at < b.length && a[at] === b[at]) at++;
  return at;
}

export function countSlashes(text: Uint8Array): usize {
  const d = simd128();
  let count = 0;
  let at = 0;
  for (; at + d.bytes <= text.length; at += d.bytes) count += popcount64(equalBits(load(d, text, at), splat8(d, SLASH)));
  for (; at < text.length; at++) if (text[at] === SLASH) count++;
  return count;
}
