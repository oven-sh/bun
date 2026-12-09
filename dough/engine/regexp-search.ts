"use dough";
import { check, findBoth, findByNibbles, findEither, isSpecialized, Narrow, Wide } from "dough";
import { caseCircles, fromPair, isLead, isTrail, sameIgnoringCase, UNSET } from "./index.ts";

export type Units = Narrow | Wide;

/** Plus the upper byte that all members have but those among the first 256: what a class has then in place of a bitmap. */
export const ONE_BLOCK = 0xfffffe00;
/** Added to that if it has none of those. */
export const NO_BYTES = 256;

const wordChars = new Uint8Array(256);
for (let c = 48; c <= 122; c++) wordChars[c] = c <= 57 || (c >= 65 && c <= 90) || c === 95 || c >= 97 ? 1 : 0;

/** It fits. The interpreter saves the check, and in a copy of it the prover learns from it. */
export function fit(x: int): u32 {
  "use inline";
  return isSpecialized() ? x : x >>> 0;
}

/** How many of the `count` numbers from `first` on are not above `c`. */
export function rank(code: Fixed<u32>, first: u32, count: u32, c: u32): u32 {
  "use noinline";
  let lo: int = first;
  let hi = first + count;
  check(hi <= code.length);
  while (lo < hi) {
    const mid = lo + Math.trunc((hi - lo) / 2);
    if (code[mid] <= c) lo = mid + 1;
    else hi = mid;
  }
  return (lo - first) >>> 0;
}

export function isInPair<S extends Units>(s: S, begin: u32, end: u32, at: u32): boolean {
  "use inline";
  return !(s instanceof Narrow) && at > begin && at < end && isTrail(s.unit(at)) && isLead(s.unit(at - 1));
}

export function sameUnits<S extends Units>(s: S, a: u32, b: u32, count: u32): boolean {
  "use noinline";
  for (let i = 0; i < count; i++) if (s.unit(a + i) !== s.unit(b + i)) return false;
  return true;
}

export function sameLetters<S extends Units>(s: S, a: u32, b: u32, count: u32, isUnicode: boolean): boolean {
  "use noinline";
  const circles = caseCircles(isUnicode);
  for (let i = 0; i < count; i++) {
    let x: u32 = s.unit(a + i);
    let y: u32 = s.unit(b + i);
    if (isUnicode && i + 1 < count && isLead(x) && isLead(y) && isTrail(s.unit(a + i + 1)) && isTrail(s.unit(b + i + 1))) {
      i++;
      x = fromPair(x, s.unit(a + i));
      y = fromPair(y, s.unit(b + i));
    }
    if (!sameIgnoringCase(circles, x, y)) return false;
  }
  return true;
}

/** Where the table at `table` ends. Counting back from there, no index has to be checked. */
export function topOf<S extends Units>(s: S, code: Fixed<u32>, table: u32): int {
  "use inline";
  const top = table + (s instanceof Narrow ? 256 : 512);
  check(top < code.length);
  return top;
}

export function bitsOf<S extends Units>(s: S, code: Fixed<u32>, top: int, c: u16): u32 {
  "use inline";
  if (s instanceof Narrow) return code[top + ((c & 255) - 256)];
  return code[top + ((Math.min(c, 256 | (c & 255)) & 511) - 512)];
}

export function bitsAt<S extends Units>(s: S, code: Fixed<u32>, table: u32, at: u32, end: u32): u32 {
  "use inline";
  const top = topOf(s, code, table);
  return at < end ? bitsOf(s, code, top, s.unit(at)) : code[top];
}

function siftedBy<S extends Units>(s: S, code: Fixed<u32>, table: int, how: u32, pos: u32, end: u32): u32 {
  "use inline";
  const at = pos + (how >>> 3);
  return at < end ? code[table + ((s.unit(at) >> (how & 7)) & 15)] : 0;
}

export function passes<S extends Units>(s: S, code: Fixed<u32>, pc: u32, pos: u32, end: u32): boolean {
  "use inline";
  const tables = code[pc + 1];
  check(tables + 48 <= code.length);
  const two = siftedBy(s, code, tables, code[pc + 2], pos, end) & siftedBy(s, code, tables + 16, code[pc + 3], pos, end);
  return (code[pc + 4] === UNSET ? two : two & siftedBy(s, code, tables + 32, code[pc + 4], pos, end)) !== 0;
}

function isListed(code: Fixed<u32>, bitmap: u32, c: u16): boolean {
  "use inline";
  if (bitmap === 0 || c < 256) return true;
  return bitmap >= ONE_BLOCK ? c >> 8 === (bitmap & 255) : ((code[bitmap + code[bitmap + (c >> 8)] + ((c >> 5) & 7)] >>> c) & 1) !== 0;
}

function isPairListed(code: Fixed<u32>, bitmap: u32, c: u32): boolean {
  if (bitmap === 0 || bitmap >= ONE_BLOCK) return bitmap === 0;
  const list = bitmap + code[bitmap];
  return (rank(code, (list + 1) >>> 0, code[list], c) & 1) !== 0;
}

export function isIn<S extends Units>(s: S, code: Fixed<u32>, top: int, bit: u32, bitmap: u32, c: u16): boolean {
  "use inline";
  if (isSpecialized() && !(s instanceof Narrow) && bitmap >= ONE_BLOCK + NO_BYTES) return c >> 8 === (bitmap & 255) && (code[top + ((c & 255) - 256)] & bit) !== 0;
  return (bitsOf(s, code, top, c) & bit) !== 0 && (s instanceof Narrow || isListed(code, bitmap, c));
}

/** In the class that the instruction at `pc` has. */
export function isInClass<S extends Units>(s: S, code: Fixed<u32>, pc: u32, c: u16): boolean {
  "use inline";
  return isIn(s, code, topOf(s, code, code[pc + 1]), code[pc + 2], code[pc + 3], c);
}

export function isInClassAt<S extends Units>(s: S, code: Fixed<u32>, pc: u32, at: u32): boolean {
  check(pc + 8 <= code.length);
  return isInClass(s, code, pc, s.unit(at));
}

/** Where the run from `from` on ends. */
export function runOf<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, stop: int): u32 {
  "use inline";
  const top = topOf(s, code, code[pc + 1]);
  const bit = code[pc + 2];
  const bitmap = code[pc + 3];
  check(stop <= s.length);
  let i: u32 = from;
  while (i < stop && isIn(s, code, top, bit, bitmap, s.unit(i))) i++;
  return i;
}

export function scanEither<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, end: u32): u32 {
  "use inline";
  if (from + code[pc + 1] > end) return UNSET;
  const offset = code[pc + 2];
  const stop = fit(end - code[pc + 1] + offset + 1);
  const found = findEither(s, fit(from + offset), stop, code[pc + 3], code[pc + 4]);
  return found === stop ? UNSET : (found - offset) >>> 0;
}

export function scanBoth<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, end: u32): u32 {
  "use inline";
  if (from + code[pc + 1] > end) return UNSET;
  const offset = code[pc + 2];
  const stop = fit(end - code[pc + 1] + offset + 1);
  const found = findBoth(s, fit(from + offset), stop, code[pc + 3], code[pc + 4], code[pc + 5]);
  return found === stop ? UNSET : (found - offset) >>> 0;
}

/** The operands for it begin at `pc + 2`. Gives `end` if it is not there. */
export function required<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: int, end: u32): u32 {
  "use noinline";
  check(pc + 5 <= code.length);
  return from >= end ? end : findBoth(s, from >>> 0, end, code[pc + 2], code[pc + 3], code[pc + 4]);
}

function fitsOfTwo<S extends Units>(s: S, code: Fixed<u32>, top: int, at: int): i32 {
  "use inline";
  check(top < code.length && at + 2 <= s.length);
  return ((bitsOf(s, code, top, s.unit(at)) << 1) | 1) & bitsOf(s, code, top, s.unit(at + 1));
}

export function scanKinds<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, end: u32): u32 {
  "use noinline";
  check(pc + 8 <= code.length && end <= s.length);
  const [a, b, c] = [topOf(s, code, code[pc + 2]), topOf(s, code, code[pc + 3]), topOf(s, code, code[pc + 4])];
  const beyond = end - code[pc + 1] + 1, whole = Math.min(beyond, end - 2);
  const of = (top: int, at: int): u32 => bitsOf(s, code, top, s.unit(at));
  let i: int = from;
  for (; i < whole; i++) if ((of(a, i) & of(b, i + 1) & of(c, i + 2)) !== 0) return fit(i);
  for (; i < beyond; i++) if ((of(a, i) & bitsAt(s, code, code[pc + 3], fit(i + 1), end) & code[c]) !== 0) return fit(i);
  return UNSET;
}

export function scanPlaces<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, end: u32): u32 {
  "use noinline";
  check(pc + 8 <= code.length);
  if (from + code[pc + 1] > end) return UNSET;
  const beyond = fit(end - code[pc + 1] + 1);
  const hasNibbles = code[pc + 4] !== 0;
  if (s instanceof Narrow && hasNibbles && beyond >= 16) {
    const found = findByNibbles(s, from, beyond, code, code[pc + 4], code[pc + 5]);
    return found === beyond ? UNSET : found;
  }
  const top = topOf(s, code, code[pc + 2]);
  const count = code[pc + 3];
  const stop = fit(end - code[pc + 1] + count);
  const done = 1 << (count - 1);
  let fits: i32 = 0;
  let i: int = from;
  for (; !hasNibbles && i + 4 <= stop; i += 4) {
    const next = ((fits << 4) | 15) & ((fitsOfTwo(s, code, top, i) << 2) | 3) & fitsOfTwo(s, code, top, i + 2);
    if ((next & (done * 15)) !== 0) break;
    fits = next;
  }
  while (i < stop && (fits & done) === 0) fits = ((fits << 1) | 1) & bitsOf(s, code, top, s.unit(i++));
  return (fits & done) === 0 ? UNSET : (i - count) >>> 0;
}

/** How many units the character has, or 0 if it is not in the class. */
export function widthIn<S extends Units>(s: S, code: Fixed<u32>, pc: u32, at: u32, end: u32): Int<0, 2> {
  check(pc + 8 <= code.length);
  const c = s.unit(at);
  if ((bitsOf(s, code, topOf(s, code, code[pc + 1]), c) & code[pc + 2]) === 0) return 0;
  if (!isLead(c) || at + 1 >= end || !isTrail(s.unit(at + 1))) return isListed(code, code[pc + 3], c) ? 1 : 0;
  return isPairListed(code, code[pc + 3], fromPair(c, s.unit(at + 1))) ? 2 : 0;
}

export function isLineEnd(c: u16): boolean {
  return c === 10 || c === 13 || (c | 1) === 0x2029;
}

export function isWord(c: u16, folds: u32): u32 {
  return c < 256 ? wordChars[c] : c === 0x17f || c === 0x212a ? folds : 0;
}

export function nextLine<S extends Units>(s: S, from: u32, end: u32): u32 {
  "use noinline";
  if (s instanceof Narrow) return (findEither(s, from, end, 0xa00ff, 0xd00ff) + 1) >>> 0;
  let i = findEither(s, from, end, 0x8fff8, 0x2028fffe);
  while (i < end && !isLineEnd(s.unit(i))) i = findEither(s, i + 1, end, 0x8fff8, 0x2028fffe);
  return (i + 1) >>> 0;
}

/** The copies of long programs call it. */
export function findApart<S extends Units>(s: S, from: u32, to: u32, one: u32, other: u32): u32 {
  "use noinline";
  return findEither(s, from, to, one, other);
}

export function untilNotIn<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, end: u32): u32 {
  "use noinline";
  check(pc + 8 <= code.length);
  let i = findApart(s, from, end, code[pc + 5], code[pc + 6]);
  while (i < end && isInClass(s, code, pc, s.unit(i))) i = findApart(s, fit(i + 1), end, code[pc + 5], code[pc + 6]);
  return i;
}

/** The first place from `from` on where what follows the instruction can begin, or else where the run ends. */
export function lazily<S extends Units>(s: S, code: Fixed<u32>, pc: u32, begin: u32, end: u32, from: u32): u32 {
  "use noinline";
  check(pc + 8 <= code.length && end <= s.length);
  const top = topOf(s, code, code[pc + 1]);
  const follows = code[pc + 4];
  const takesPairs = code[pc + 5] !== 0;
  for (let i: u32 = from; i < end; i++) {
    const c = s.unit(i);
    if ((bitsOf(s, code, top, c) & follows) !== 0 && !(takesPairs && isInPair(s, begin, end, i))) return i;
    if (!isIn(s, code, top, code[pc + 2], code[pc + 3], c)) return i;
  }
  return end;
}

export function hurryOn<S extends Units>(s: S, code: Fixed<u32>, pc: u32, from: u32, end: u32): u32 {
  "use noinline";
  check(pc + 8 <= code.length && end <= s.length);
  const top = topOf(s, code, code[pc + 1]), here = code[pc + 2], next = code[pc + 3];
  let i = from;
  while (i + 1 < end && ((bitsOf(s, code, top, s.unit(i)) & here) | (bitsOf(s, code, top, s.unit(i + 1)) & next)) === 0) i++;
  return i;
}

/** The last place in `low..from` that has a unit of the set, or `UNSET`. */
export function backTo<S extends Units>(s: S, code: Fixed<u32>, table: u32, bit: u32, low: u32, from: u32): u32 {
  "use noinline";
  const top = topOf(s, code, table);
  check(from <= s.length);
  for (let i: u32 = from; i > low; i--) if ((bitsOf(s, code, top, s.unit(i - 1)) & bit) !== 0) return i - 1;
  return UNSET;
}

export function backToPoint<S extends Units>(s: S, code: Fixed<u32>, table: u32, bit: u32, low: u32, end: u32, from: u32): u32 {
  "use noinline";
  for (let i: u32 = from; ; i--) {
    if ((bitsAt(s, code, table, i, end) & bit) !== 0 && !isInPair(s, low, end, i)) return i;
    if (i <= low) return UNSET;
  }
}
