"use on demand";
import { areSameUnits, countUnit, pushNarrowed, sameHead, sameHeadAcross, sameHeadOfUnits } from "../../rust/alike.ts";
import { Buf, encodeUtf16, textOf } from "../../rust/buf.ts";
import { type Bytes, cut, isSame, lower } from "../../rust/bytes.ts";
import { Ref, orderOf, unreachable, wrappingSub } from "../../rust/core.ts";
import { isAsciiCode, orderOfOptions } from "../../rust/formatting.ts";
import { absDiff, divCeil, isqrtUsize, nextPowerOfTwo, usizeOf, usizeOfInt, wrappingPowU64 } from "../../rust/integers.ts";
import { at2, both, lastPositionFrom } from "../../rust/lists.ts";
import { storedAll } from "../../rust/pointers.ts";
import { encodeUtf16Char, saturatingMulUsize } from "../../rust/rare.ts";
import { inCase, toLowercaseChar } from "../../rust/texts.ts";
import { type SliceOf, Vec, filled, pinned, roomy, vecOf } from "../../rust/vec.ts";
import { bitOf, ctz64, int, load16, store16, subarray, u64, wrapU64 } from "dough";
import {
  type CodeUnits,
  CodeUnitsKind,
  getValueOfCodeUnits,
  getValueOfCodeUnits_2,
  u16FromU8,
  u16IndexOfUnit,
  u16LastIndexOfUnit,
  u16Units,
  u8IndexOfUnit,
  u8LastIndexOfUnit,
  u8Units,
} from "../bun-core/index.ts";
import { isIdentifierPart } from "../bun-core/string/identifier.ts";
import { immutableCountChar } from "../bun-core/string/immutable.ts";
import { copyU8IntoU16 } from "../bun-core/string/immutable/unicode.ts";
import { isJsWhitespace } from "../bun-core/string/immutable/whitespace.ts";
import { atomEq, boxU8sEqPartialEq, u64AndEitherWidthCmpOrd2, u64AndU8sCmpOrd2 } from "../common/answers.ts";
import { filled32U64 } from "../common/members.ts";
import { ThrownDecodeUtf16Error } from "../common/records.ts";
import { ownEq } from "../common/traits.ts";
import { DecodeUtf16 } from "../model/core/char/decode.ts";
import { EncodedSlice } from "../model/core/string.ts";
import { byteBits } from "../model/highway.ts";
import { Matches, diffShort, diffShort_2, diffShort_4 } from "./bit-rows.ts";
import { ElemCommonPrefix, Hunk, Interner, MAX_LEN, diffSharedTokens, hash, searchBounded } from "./index.ts";
import { Lines, follow } from "./lines.ts";
import { trim, trim_U8 } from "./patch.ts";
import { Wyhash } from "../wyhash/index.ts";

/** What a unit is to [`Split::Words`]. */
const enum Class {
  Word,
  /** Particles follow words of other scripts without a space. */
  Hangul,
  Space,
  Return,
  Newline,
  HighSurrogate,
  LowSurrogate,
  Other,
}

const LATIN1: Lasting<[Class, Class | null][]> = ((): Lasting<[Class, Class | null][]> => {
  const table = filled(256, classWithNext(Class.Other));
  let unit: usize = 0;
  while (unit < 0x100) {
    table[unit] = classWithNext(classOfLatin1(unit >>> 0));
    unit++;
  }
  return table.slice();
})();

const LATIN1_AT_HAND: Inline<Lasting<[Class, Class | null][]>, 256> = LATIN1.slice();
const GRAMS: [usize, usize, usize, usize, usize] = [2, 4, 6, 8, 16];
const READ_UNTIL_FURTHER_THAN_TABLE: Lasting<usize[]> = [GRAMS[0], GRAMS[1], GRAMS[2], GRAMS[3], GRAMS[4]];

function filled64U16(x: u16): Lasting<u16[]> {
  "use inline";
  return pinned(new Room64U16(new Array<u16>(64).fill(x))).all;
}

export function u16PushLowercase(text: Lasting<u16[]>, out: Pinned<Vec<u16>>): void {
  const start = out.length;
  let hasSigma: boolean = false;
  const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(text, null);
  for (let point: u32 | ThrownDecodeUtf16Error | null = iterator.next(); point !== null; point = iterator.next()) {
    if (!(point instanceof ThrownDecodeUtf16Error) && isAsciiCode(point)) {
      out.push(lower(point) & 0xffff);
    } else if (!(point instanceof ThrownDecodeUtf16Error)) {
      hasSigma ||= point === 931;
      for (const lower2 of toLowercaseChar(point)) out.add(encodeUtf16Char(lower2, [0, 0]));
    } else {
      if (!(point instanceof ThrownDecodeUtf16Error)) unreachable();
      const alone = point.error;
      out.push(alone);
    }
  }
  // At the end of a word it is `ς`, which only `str` knows. U+FFFD is as long as the surrogate that it replaces.
  if (hasSigma) {
    const iterator: Pinned<DecodeUtf16> = new DecodeUtf16(text, null);
    const all = pinned(new Vec<u32>());
    for (let next: u32 | ThrownDecodeUtf16Error | null = iterator.next(); next !== null; next = iterator.next()) {
      let result: u32;
      try {
        const result2 = next;
        if (result2 instanceof ThrownDecodeUtf16Error) throw result2;
        result = result2;
      } catch (e) {
        if (!(e instanceof ThrownDecodeUtf16Error)) throw e;
        result = 65533;
      }
      all.push(result);
    }
    const lower2 = inCase(textOf(all.all()), false);
    const encodeUtf162 = encodeUtf16(lower2);
    const count = Math.min(out.length - start, encodeUtf162.length);
    for (let i = 0; i < count; i++) {
      const lower2 = encodeUtf162[i];
      if (lower2 === 962) out.room[start + i] = lower2;
    }
  }
}

export function is<T_>(unit: T_ | null, ascii: u8, fromU8: (self: u8) => T_): boolean {
  return unit === fromU8(ascii);
}

function commonPrefixAcross(latin12: Bytes, utf16: Lasting<u16[]>): usize {
  return sameHeadAcross(latin12, utf16);
}

function commonPrefix<U, V>(a: U, b: V, units: (s: U) => CodeUnits, units2: (s: V) => CodeUnits): usize {
  "use inline";
  const codeUnits = units(a);
  const units22 = units2(b);
  if (codeUnits.kind === CodeUnitsKind.U8 && units22.kind === CodeUnitsKind.U8) {
    const a = codeUnits.value;
    const b = units22.value;
    return commonPrefixOfOneWidth_U8(a, b);
  }
  if (codeUnits.kind === CodeUnitsKind.U16 && units22.kind === CodeUnitsKind.U16) {
    const a = codeUnits.value;
    const b = units22.value;
    return commonPrefixOfOneWidth(a, b);
  }
  if (!(
    (codeUnits.kind === CodeUnitsKind.U8 && units22.kind === CodeUnitsKind.U16) ||
    (codeUnits.kind === CodeUnitsKind.U16 && units22.kind === CodeUnitsKind.U8)
  ))
    unreachable();
  const a2 =
    codeUnits.kind === CodeUnitsKind.U8 && units22.kind === CodeUnitsKind.U16
      ? getValueOfCodeUnits(codeUnits)
      : codeUnits.kind === CodeUnitsKind.U16 && units22.kind === CodeUnitsKind.U8
        ? getValueOfCodeUnits(units22)
        : unreachable();
  const b2 =
    codeUnits.kind === CodeUnitsKind.U8 && units22.kind === CodeUnitsKind.U16
      ? getValueOfCodeUnits_2(units22)
      : codeUnits.kind === CodeUnitsKind.U16 && units22.kind === CodeUnitsKind.U8
        ? getValueOfCodeUnits_2(codeUnits)
        : unreachable();
  return commonPrefixAcross(a2, b2);
}

function commonPrefixOfOneWidth(a: Lasting<u16[]>, b: Lasting<u16[]>): usize {
  "use inline";
  return sameHeadOfUnits(a, b);
}

function commonPrefixOfOneWidth_U8(a: Bytes, b: Bytes): usize {
  "use inline";
  return sameHead(a, b);
}

export function tokensIsSame(a: Lasting<u16[]>, b: Lasting<u16[]>): boolean {
  "use inline";
  return areSameUnits(a, b);
}

export function isSame_U16U8(a: Lasting<u16[]>, b: Bytes): boolean {
  "use inline";
  return a.length === b.length && sameHeadAcross(b, a) === a.length;
}

export function isSame_U8U16(a: Bytes, b: Lasting<u16[]>): boolean {
  "use inline";
  return a.length === b.length && sameHeadAcross(a, b) === a.length;
}

export function isSame_U8U8(a: Bytes, b: Bytes): boolean {
  "use inline";
  return isSame(a, b);
}

/** What a token is. */
export const enum Split {
  /** A line with its `\n`. */
  Lines,
  /** A word, a run of spaces, a line ending, or any other code point. */
  Words,
  /** A code point. */
  Chars,
}

function isHigh<T_ extends number>(unit: T_): boolean {
  return (unit & 64512) === 55296;
}

function isLow<T_ extends number>(unit: T_): boolean {
  return (unit & 64512) === 56320;
}

function classOfLatin1(unit: u32): Class {
  switch (unit) {
    case 10:
      return Class.Newline;
    case 13:
      return Class.Return;
    case 215:
    case 247:
      return Class.Other;
    case 48:
    case 49:
    case 50:
    case 51:
    case 52:
    case 53:
    case 54:
    case 55:
    case 56:
    case 57:
    case 65:
    case 66:
    case 67:
    case 68:
    case 69:
    case 70:
    case 71:
    case 72:
    case 73:
    case 74:
    case 75:
    case 76:
    case 77:
    case 78:
    case 79:
    case 80:
    case 81:
    case 82:
    case 83:
    case 84:
    case 85:
    case 86:
    case 87:
    case 88:
    case 89:
    case 90:
    case 95:
    case 97:
    case 98:
    case 99:
    case 100:
    case 101:
    case 102:
    case 103:
    case 104:
    case 105:
    case 106:
    case 107:
    case 108:
    case 109:
    case 110:
    case 111:
    case 112:
    case 113:
    case 114:
    case 115:
    case 116:
    case 117:
    case 118:
    case 119:
    case 120:
    case 121:
    case 122:
      return Class.Word;
  }
  if (unit === 170 || unit === 173 || unit === 181 || unit === 186 || (unit >= 192 && unit <= 255)) return Class.Word;
  if (isJsWhitespace(unit)) return Class.Space;
  return Class.Other;
}

/** Han, kana, Yi, Thai, Lao, Myanmar, Khmer and the Tai scripts have no spaces between words. */
function classByRange(unit: u32): Class | null {
  if (unit === 711 || (unit >= 728 && unit <= 733) || unit === 903 || (unit >= 8592 && unit <= 11263)) return Class.Other;
  if ((unit >= 0x100 && unit <= 767) || (unit >= 0x400 && unit <= 1151)) return Class.Word;
  if (
    (unit >= 3584 && unit <= 3839) ||
    (unit >= 0x1000 && unit <= 4255) ||
    (unit >= 6016 && unit <= 6143) ||
    (unit >= 6480 && unit <= 6655)
  ) {
    return Class.Other;
  }
  if ((unit >= 6688 && unit <= 6831) || (unit >= 43488 && unit <= 43519) || (unit >= 43616 && unit <= 43743)) return Class.Other;
  if ((unit >= 0x1100 && unit <= 4607) || (unit >= 12592 && unit <= 12687) || (unit >= 44032 && unit <= 55295)) return Class.Hangul;
  if ((unit >= 43360 && unit <= 43391) || (unit >= 65440 && unit <= 65500)) return Class.Hangul;
  if (
    (unit >= 11904 && unit <= 12287) ||
    (unit >= 12289 && unit <= 42191) ||
    (unit >= 57344 && unit <= 64255) ||
    (unit >= 65377 && unit <= 65439)
  ) {
    return Class.Other;
  }
  if (unit >= 55296 && unit <= 56319) return Class.HighSurrogate;
  if (unit >= 56320 && unit <= 57343) return Class.LowSurrogate;
  if ((unit >= 8400 && unit <= 8447) || (unit >= 65024 && unit <= 65039)) {
    // These follow emoji and other symbols.
    return Class.Other;
  }
  return null;
}

/** And the class that the next unit needs to be in the same token. */
function classWithNext(self: Class): [Class, Class | null] {
  let next: Class | null;
  switch (self) {
    case Class.Word:
    case Class.Hangul:
    case Class.Space:
      next = self;
      break;
    case Class.Return:
      next = Class.Newline;
      break;
    case Class.HighSurrogate:
      next = Class.LowSurrogate;
      break;
    default:
      next = null;
      break;
  }
  return [self, next];
}

/** Inlined, it makes the loops over Latin-1 a call for each unit. */
function classLookUp(unit: u32): [Class, Class | null] {
  "use noinline";
  const class2 = classByRange(unit);
  const class_ =
    class2 ??
    (class2 === null && isIdentifierPart(unit | 0) ? Class.Word : class2 === null && isJsWhitespace(unit) ? Class.Space : Class.Other);
  return classWithNext(class_);
}

function classOf_258(unit: u32): [Class, Class | null] {
  "use inline";
  if (unit < 256) {
    const known = LATIN1_AT_HAND[unit];
    return known;
  }
  return BLOCKS[Math.trunc(unit / 64) % 0x400] ?? classLookUp(unit);
}

/** For 64 units each, if they have the same class. */
const BLOCKS: Lasting<([Class, Class | null] | null)[]> = ((): Lasting<([Class, Class | null] | null)[]> => {
  const table: Lasting<([Class, Class | null] | null)[]> = filled(1024, null);
  let unit: u32 = 0;
  while (unit <= 0xffff) {
    const at = Math.trunc(unit / 64);
    const class_ = classByRange(unit);
    const x = table[at];
    if (class_ !== null && x === null) {
      table[at] = classWithNext(class_);
    } else if (class_ === null || x === null || class_ !== x[0]) {
      table[at] = null;
      unit = (unit | 63) >>> 0;
    }
    unit = (unit + 1) >>> 0;
  }
  return table.slice();
})();

/** The end of the token that `text[at]` is in. */
export function splitEnd(self: Split, text: Lasting<u16[]>, at: usize): usize {
  const rest = subarray(text, at);
  let x: usize;
  switch (self) {
    case Split.Lines: {
      const index = u16IndexOfUnit(rest, 10);
      x = index !== null ? index + 1 : rest.length;
      break;
    }
    case Split.Chars:
      x = 1 + bitOf(isHigh<u16>(rest[0]) && 1 < rest.length && isLow<u16>(rest[1]));
      break;
    default: {
      let expected: Class | null = null;
      let count = 0;
      let count2 = 0;
      for (const item of rest) {
        const [class_, next] = classOf_258(item);
        const old = expected;
        expected = next;
        const x = old === class_;
        if (!(count2++ >= 1)) continue;
        if (!x) break;
        count++;
      }
      x = 1 + count;
      break;
    }
  }
  return at + x;
}

/** The end of the token that `text[at]` is in. */
export function splitEnd_U8(self: Split, text: Bytes, at: usize): usize {
  const rest = cut(text, at);
  let x: usize;
  switch (self) {
    case Split.Lines: {
      const index = u8IndexOfUnit(rest, 10);
      x = index !== null ? index + 1 : rest.length;
      break;
    }
    case Split.Chars:
      x = 1 + bitOf(isHigh<u8>(rest[0]) && 1 < rest.length && isLow<u8>(rest[1]));
      break;
    default: {
      let expected: Class | null = null;
      let count = 0;
      let count2 = 0;
      for (const item of rest) {
        const [class_, next] = classOf_258(item);
        const old = expected;
        expected = next;
        const x = old === class_;
        if (!(count2++ >= 1)) continue;
        if (!x) break;
        count++;
      }
      x = 1 + count;
      break;
    }
  }
  return at + x;
}

export function splitCount<T_ extends number, U extends SliceOf<T_>>(
  tokensSplit: Split,
  text: U,
  fromU8: (self: u8) => T_,
  units: (s: U) => CodeUnits,
): usize {
  const unterminated = bitOf(text.length !== 0 && !is<T_>(text.length > 0 ? text[text.length - 1] : null, 10, fromU8));
  const codeUnits = units(text);
  if (tokensSplit === Split.Lines) return countNewlines<U>(text, units) + unterminated;
  if (tokensSplit === Split.Chars && codeUnits.kind === CodeUnitsKind.U8) {
    const text = codeUnits.value;
    return text.length;
  }
  if (tokensSplit === Split.Chars && codeUnits.kind === CodeUnitsKind.U16) {
    const text = codeUnits.value;
    return text.length - countPairs(text);
  }
  let expected: Class | null = null;
  let count = 0;
  for (const item of text) {
    const [class_, next] = classOf_258(item);
    const old = expected;
    expected = next;
    if (old === class_) continue;
    count++;
  }
  return count;
}

function splitIsBoundary(self: Split, text: Lasting<u16[]>, at: usize): boolean {
  "use inline";
  return at === 0 || at === text.length || splitEnd(self, subarray(text, at - 1, at + 1), 0) === 1;
}

function splitIsBoundary_U8(self: Split, text: Bytes, at: usize): boolean {
  "use inline";
  return at === 0 || at === text.length || splitEnd_U8(self, cut(text, at - 1, at + 1), 0) === 1;
}

/** The length of the tokens that both texts start with. */
export function splitCommonHead(self: Split, a: Lasting<u16[]>, b: Lasting<u16[]>): usize {
  let head: usize = commonPrefix(a, b, u16Units, u16Units);
  if (self === Split.Lines && head < Math.max(a.length, b.length)) return lineStart(a, head);
  while (!(splitIsBoundary(self, a, head) && splitIsBoundary(self, b, head))) head--;
  return head;
}

/** The length of the tokens that both texts start with. */
export function splitCommonHead_U16U8(self: Split, a: Lasting<u16[]>, b: Bytes): usize {
  let head: usize = commonPrefix(a, b, u16Units, u8Units);
  if (self === Split.Lines && head < Math.max(a.length, b.length)) return lineStart(a, head);
  while (!(splitIsBoundary(self, a, head) && splitIsBoundary_U8(self, b, head))) head--;
  return head;
}

/** The length of the tokens that both texts start with. */
export function splitCommonHead_U8U16(self: Split, a: Bytes, b: Lasting<u16[]>): usize {
  let head: usize = commonPrefix(a, b, u8Units, u16Units);
  if (self === Split.Lines && head < Math.max(a.length, b.length)) return lineStart_U8(a, head);
  while (!(splitIsBoundary_U8(self, a, head) && splitIsBoundary(self, b, head))) head--;
  return head;
}

/** The length of the tokens that both texts start with. */
export function splitCommonHead_U8U8(self: Split, a: Bytes, b: Bytes): usize {
  let head: usize = commonPrefix(a, b, u8Units, u8Units);
  if (self === Split.Lines && head < Math.max(a.length, b.length)) return lineStart_U8(a, head);
  while (!(splitIsBoundary_U8(self, a, head) && splitIsBoundary_U8(self, b, head))) head--;
  return head;
}

/** How many surrogate pairs there are. */
function countPairs(text: Lasting<u16[]>): usize {
  // A sum as wide as a unit fills the lanes of a vector.
  const next: Lasting<u16[]> = 1 <= text.length ? subarray(text, 1) : [];
  const count = Math.trunc((text.length + 0x8000 - 1) / 0x8000);
  const count2 = Math.trunc((next.length + 0x8000 - 1) / 0x8000);
  const count3 = Math.min(count, count2);
  let sum: usize = 0;
  for (let i = 0; i < count3; i++) {
    const from = i * 0x8000;
    const to = Math.min(i * 0x8000 + 0x8000, text.length);
    const from2 = i * 0x8000;
    const to2 = Math.min(i * 0x8000 + 0x8000, next.length);
    const these = subarray(text, from, to);
    const next2 = subarray(next, from2, to2);
    const count = Math.min(these.length, next2.length);
    let sum2: u16 = 0;
    for (let i2 = 0; i2 < count; i2++) sum2 += bitOf(both(isHigh<u16>(these[i2]), isLow<u16>(next2[i2])));
    sum += sum2;
  }
  return sum;
}

export function countNewlines<U>(text: U, units: (s: U) => CodeUnits): usize {
  const codeUnits = units(text);
  if (codeUnits.kind === CodeUnitsKind.U8) {
    const text = codeUnits.value;
    return immutableCountChar(text, 10);
  }
  const codeUnitsText = codeUnits.value;
  return countUnit(codeUnitsText, 10);
}

/** In units. */
export const LONG_LINE: usize = 0x100;

/**
 * Calls `found` with the place after each `\n`. A search is the fastest way through a long line, and slow to start
 * for each of many short ones.
 */
export function forEachLineEnd(text: Lasting<u16[]>, found: (a: usize) => void): void {
  const newline: u16 = 10;
  const bits = pinned(new Vec<u64>());
  const narrow = pinned(new Buf());
  let from: usize = 0;
  for (;;) {
    const length = u16IndexOfUnit(subarray(text, from), newline);
    if (length === null) break;
    from += length + 1;
    found(from);
    if (length >= LONG_LINE || text.length - from < LONG_LINE) continue;
    const block = subarray(text, from, Math.min(text.length, from + 0x1000));
    const codeUnits = u16Units(block);
    let bytes: Bytes;
    if (codeUnits.kind === CodeUnitsKind.U8) {
      const codeUnitsBytes = codeUnits.value;
      bytes = codeUnitsBytes;
    } else {
      const units = codeUnits.value;
      // A unit above 0xFF becomes 0xFF, so U+010A is not a newline. The bytes of the units are not searched because
      // every letter of Gujarati and Punjabi has a 0x0A.
      narrow.length = 0;
      pushNarrowed(units, narrow);
      bytes = narrow.bytes();
    }
    byteBits(bytes, 10, bits);
    const all = bits.all();
    const from2 = from + 1;
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const start = from2 + i * 64;
      let word: u64 = all[i];
      while (word !== 0n) {
        found(start + ctz64(word));
        word &= wrapU64(word - 1n);
      }
    }
    from += block.length;
  }
}

/**
 * Calls `found` with the place after each `\n`. A search is the fastest way through a long line, and slow to start
 * for each of many short ones.
 */
export function forEachLineEnd_U8Fn(text: Bytes, found: (a: usize) => void): void {
  const newline: u8 = 10;
  const bits = pinned(new Vec<u64>());
  const narrow = pinned(new Buf());
  let from: usize = 0;
  for (;;) {
    const length = u8IndexOfUnit(cut(text, from), newline);
    if (length === null) break;
    from += length + 1;
    found(from);
    if (length >= LONG_LINE || text.length - from < LONG_LINE) continue;
    const block = cut(text, from, Math.min(text.length, from + 0x1000));
    const codeUnits = u8Units(block);
    let bytes: Bytes;
    if (codeUnits.kind === CodeUnitsKind.U8) {
      const codeUnitsBytes = codeUnits.value;
      bytes = codeUnitsBytes;
    } else {
      const units = codeUnits.value;
      // A unit above 0xFF becomes 0xFF, so U+010A is not a newline. The bytes of the units are not searched because
      // every letter of Gujarati and Punjabi has a 0x0A.
      narrow.length = 0;
      pushNarrowed(units, narrow);
      bytes = narrow.bytes();
    }
    byteBits(bytes, 10, bits);
    const all = bits.all();
    const from2 = from + 1;
    const count = all.length;
    for (let i = 0; i < count; i++) {
      const start = from2 + i * 64;
      let word: u64 = all[i];
      while (word !== 0n) {
        found(start + ctz64(word));
        word &= wrapU64(word - 1n);
      }
    }
    from += block.length;
  }
}

/** Just after the last `\n` before `at`. */
export function lineStart(text: Lasting<u16[]>, at: usize): usize {
  "use inline";
  const lastIndex = u16LastIndexOfUnit(subarray(text, 0, at), 10);
  return lastIndex !== null ? lastIndex + 1 : 0;
}

/** Just after the last `\n` before `at`. */
export function lineStart_U8(text: Bytes, at: usize): usize {
  "use inline";
  const lastIndex = u8LastIndexOfUnit(cut(text, 0, at), 10);
  return lastIndex !== null ? lastIndex + 1 : 0;
}

/** One replacement, as code units of the texts and as indices of their tokens. */
export class Edit implements Value {
  constructor(
    readonly units: Hunk,
    readonly tokens: Hunk,
  ) {}
}

function find(known: Pinned<Interner<Bytes>>, units: Bytes): u32 | null {
  return known.find(units, boxU8sEqPartialEq, u64AndU8sCmpOrd2);
}

/** Equal to a token of the other width that has the same units. No larger than a slice. */
export class EitherWidth implements Value {
  constructor(readonly value: EncodedSlice) {}

  cmp(other: EitherWidth): int {
    return this.cmp2(other);
  }

  units(): CodeUnits {
    "use inline";
    if (this.value.is16bit()) return { kind: CodeUnitsKind.U16, value: this.value.utf16Slice() };
    return { kind: CodeUnitsKind.U8, value: this.value.bytes };
  }

  static of<U>(units: U, units2: (s: U) => CodeUnits): EitherWidth {
    const codeUnits = units2(units);
    const encodedSlice = codeUnits.kind === CodeUnitsKind.U8 ? EncodedSlice.latin1(codeUnits.value) : EncodedSlice.utf16(codeUnits.value);
    return new EitherWidth(encodedSlice);
  }

  static find<U>(known: Pinned<Interner<EitherWidth>>, units: U, units2: (s: U) => CodeUnits): u32 | null {
    "use inline";
    return known.find(EitherWidth.of<U>(units, units2), ownEq, u64AndEitherWidthCmpOrd2);
  }

  /** Of the UTF-16 form, so that it is the same for both widths. */
  hash(): u64 {
    "use inline";
    const units = this.units();
    let wide: Lasting<u16[]>;
    let utf16: Lasting<u16[]>;
    switch (units.kind) {
      case CodeUnitsKind.U16: {
        const utf162 = units.value;
        utf16 = utf162;
        break;
      }
      case CodeUnitsKind.U8: {
        const latin12 = units.value;
        if (latin12.length > PART) return hashInParts(latin12);
        const latin13 = units.value;
        wide = filled(64, 0);
        copyU8IntoU16(wide, latin13);
        utf16 = subarray(wide, 0, latin13.length);
        break;
      }
    }
    return hash(
      storedAll(utf16, 2, (bytes, to, at) => {
        store16(to, at, load16(to, at) | bytes);
      }),
    );
  }

  eq(other: EitherWidth): boolean {
    const a = this.units();
    const b = other.units();
    if (a.kind === CodeUnitsKind.U8) {
      const a2 = a.value;
      if (b.kind === CodeUnitsKind.U8) return isSame_U8U8(a2, b.value);
      const b2 = b.value;
      return isSame_U8U16(a2, b2);
    }
    const a2 = a.value;
    if (b.kind === CodeUnitsKind.U8) return isSame_U16U8(a2, b.value);
    const b2 = b.value;
    return tokensIsSame(a2, b2);
  }

  cmp2(other: EitherWidth): int {
    const a = this.units();
    const b = other.units();
    if (a.kind === CodeUnitsKind.U8) {
      const a2 = a.value;
      if (b.kind === CodeUnitsKind.U8) {
        const b2 = b.value;
        const at = commonPrefix(a2, b2, u8Units, u8Units);
        const unit: u32 | null = at < a2.length ? a2[at] : null;
        return orderOfOptions(unit, at < b2.length ? b2[at] : null, (x, y) => orderOf(x, y));
      }
      const b2 = b.value;
      const at = commonPrefix(a2, b2, u8Units, u16Units);
      const unit: u32 | null = at < a2.length ? a2[at] : null;
      return orderOfOptions(unit, at < b2.length ? b2[at] : null, (x, y) => orderOf(x, y));
    }
    const a2 = a.value;
    if (b.kind === CodeUnitsKind.U8) {
      const b2 = b.value;
      const at = commonPrefix(a2, b2, u16Units, u8Units);
      const unit: u32 | null = at < a2.length ? a2[at] : null;
      return orderOfOptions(unit, at < b2.length ? b2[at] : null, (x, y) => orderOf(x, y));
    }
    const b2 = b.value;
    const at = commonPrefix(a2, b2, u16Units, u16Units);
    const unit: u32 | null = at < a2.length ? a2[at] : null;
    return orderOfOptions(unit, at < b2.length ? b2[at] : null, (x, y) => orderOf(x, y));
  }
}

/** How many units of Latin-1 are widened at a time. */
const PART: usize = 64;

function hashInParts(latin12: Bytes): u64 {
  "use noinline";
  const hash = Wyhash.init(0n);
  const wide = filled64U16(0);
  const count = Math.trunc((latin12.length + PART - 1) / PART);
  for (let i = 0; i < count; i++) {
    const part = cut(latin12, i * PART, Math.min(i * PART + PART, latin12.length));
    copyU8IntoU16(wide, part);
    hash.update(
      storedAll(subarray(wide, 0, part.length), 2, (bytes, to, at) => {
        store16(to, at, load16(to, at) | bytes);
      }),
    );
  }
  return hash.final();
}

/** What tokens can differ in and still match. */
export class Ignore implements Value {
  constructor(
    readonly case_: boolean,
    /** At both ends. */
    readonly whitespace: boolean,
  ) {}

  trim(token: Lasting<u16[]>): Lasting<u16[]> {
    "use inline";
    if (this.whitespace) return trim(token);
    return token;
  }

  trimU8(token: Bytes): Bytes {
    "use inline";
    if (this.whitespace) return trim_U8(token);
    return token;
  }
}

/** `text.replaceAll("\r\n", "\n")`. `None` if there is no `\r`. */
export function stripTrailingCr(text: Lasting<u16[]>): Pinned<Vec<u16>> | null {
  if (u16IndexOfUnit(text, 13) === null) return null;
  const out = pinned(roomy<u16>(text.length));
  let from: usize = 0;
  forEachLineEnd(text, end => {
    const from2 = from;
    if (end - from2 >= 2) {
      const cr = text[end - 2];
      if (is<u16>(cr, 13, u16FromU8)) {
        out.add(subarray(text, from, end - 2));
        from = end - 1;
        return;
      }
    }
  });
  out.add(subarray(text, from));
  return out;
}

/** `hunks` and `offsets` count from the token at the unit `head`, which has `before` tokens before it. */
function edits(hunks: Pinned<Vec<Hunk>>, head: usize, before: usize, offsets: [Pinned<Vec<u32>>, Pinned<Vec<u32>>] | null): Vec<Edit> {
  "use inline";
  const all = hunks.all();
  const vec = pinned(new Vec<Edit>());
  vec.reserve(all.length);
  for (const item of all) {
    const side = 0 as usize;
    const token = item.aLo;
    const side2 = 0 as usize;
    const token2 = item.aHi;
    const side3 = 1 as usize;
    const token3 = item.bLo;
    const side4 = 1 as usize;
    const token4 = item.bHi;
    vec.push(
      new Edit(
        new Hunk(
          /* aLo */ offsets !== null ? at2(offsets, side).room[token] : head + token,
          /* aHi */ offsets !== null ? at2(offsets, side2).room[token2] : head + token2,
          /* bLo */ offsets !== null ? at2(offsets, side3).room[token3] : head + token3,
          /* bHi */ offsets !== null ? at2(offsets, side4).room[token4] : head + token4,
        ),
        new Hunk(before + item.aLo, before + item.aHi, before + item.bLo, before + item.bHi),
      ),
    );
  }
  return vec.moved();
}

/** As [`diff_text`], of tokens that are numbers below `distinct`, at most `i32::MAX` on each side. */
export function diffIds(a: Lasting<u32[]>, b: Lasting<u32[]>, distinct: usize, maxEdits: usize): Pinned<Vec<Hunk>> | null {
  if (absDiff(a.length, b.length) > maxEdits) return null;
  const ceil = divCeil(b.length, 64);
  let hunks: Pinned<Vec<Hunk>>;
  matched: {
    if (a.length + distinct > SHORT) {
      hunks = diffLong(a, b, distinct, maxEdits);
      break matched;
    }
    switch (ceil) {
      case 0:
      case 1:
        hunks = diffShort(a, b, distinct);
        break matched;
      case 2:
        hunks = diffShort_2(a, b, distinct);
        break matched;
      case 3:
      case 4:
        hunks = diffShort_4(a, b, distinct);
        break matched;
    }
    hunks = diffLong(a, b, distinct, maxEdits);
  }
  const all = hunks.all();
  let sum: usize = 0;
  for (const item of all) sum += item.deleted() + item.inserted();
  return sum <= maxEdits ? hunks : null;
}

/** The most rows and masks of [`diff_short`], of up to 32 bytes each. */
const SHORT: usize = 0x400;

function diffLong(a: Lasting<u32[]>, b: Lasting<u32[]>, distinct: usize, maxEdits: usize): Vec<Hunk> {
  return diffSharedTokens(a, b, distinct, (sharedA, sharedB, changedA, changedB) => {
    const unshared = a.length - sharedA.length + (b.length - sharedB.length);
    const maxEdits2 = Math.max(maxEdits - unshared, 0);
    mark(sharedA, sharedB, distinct, maxEdits2, changedA, changedB);
  });
}

/** Enough for 70,000 rows of 70,000 bits. */
export const ROW_WORK: usize = 0x4c4b400;

const ROW_WORK_PER_TOKEN: usize = 32;

/** Enough for 8,300 insertions and as many deletions. */
const SEARCH_WORK: usize = 0x42c1d80;

const SEARCH_WORK_PER_TOKEN: usize = 16;

/** About what it takes to find out what else there is to try. */
const FIRST_WORK_PER_TOKEN: usize = 8;

/** The search is fast if the sequences are close, which only running it tells. What rows of bits cost is known before. */
function mark(
  a: Lasting<u32[]>,
  b: Lasting<u32[]>,
  distinct: usize,
  maxEdits: usize,
  changedA: Lasting<boolean[]>,
  changedB: Lasting<boolean[]>,
): void {
  const tokens = a.length + b.length;
  const first = FIRST_WORK_PER_TOKEN * tokens;
  let rows: [Pinned<Matches>, usize] | null = null as [Pinned<Matches>, usize] | null;
  let isTooFar: boolean = false;
  const more = (): usize => {
    const matches = pinned(Matches.new(b, distinct));
    const cost = matches.cost(a);
    const hasRows = cost <= ROW_WORK + ROW_WORK_PER_TOKEN * tokens;
    const more2 = hasRows ? Math.max(Math.trunc(cost / 3) - first, 0) : SEARCH_WORK + SEARCH_WORK_PER_TOKEN * tokens - first;
    const least = more2 > 0 ? matches.leastEdits(a) : 0;
    if (least > maxEdits) {
      isTooFar = true;
      return 0;
    }
    rows = hasRows ? [matches, cost] : null;
    const reach = Math.min(editsWithin(absDiff(a.length, b.length), first + more2), maxEdits);
    // If the counts stop the search, all that is left to show is that `max_edits` is too few.
    if (more2 > 0 && (least <= reach || maxEdits < 0 + Math.trunc(a.length / GRAMS[0]))) {
      const read = readUntilFurtherThan(a, b, reach);
      if (read !== null) {
        // Not tried if, at this rate, `a` is too short to show it.
        isTooFar =
          reach === maxEdits || (saturatingMulUsize(maxEdits, read) < reach * a.length && readUntilFurtherThan(a, b, maxEdits) !== null);
        return 0;
      }
    }
    if (least > reach) return 0;
    return more2;
  };
  const work = pinned(new Work(first, more));
  const search2 = search(a, b, maxEdits, work);
  const matches = rows;
  if (search2.kind === SearchKind.Found) {
    const script = search2.value;
    scriptMark(script, a, b, changedA, changedB);
    return;
  }
  if (search2.kind === SearchKind.OutOfWork && matches !== null) {
    const [matches2, cost] = matches;
    if (!isTooFar) {
      matches2.mark(a, cost, maxEdits, changedA, changedB);
      return;
    }
  }
  if (search2.kind === SearchKind.OutOfWork && matches === null && !isTooFar && Math.max(a.length, b.length) < MAX_LEN) {
    searchBounded(a, b, changedA, changedB);
    return;
  }
  changedA.fill(true);
  changedB.fill(true);
}

class Work implements Value {
  constructor(
    public left: int,
    /** Asked once, when none is left. */
    public more: (() => usize) | null,
  ) {}

  /** False if that was too much. */
  spend(this: Pinned<Work>, steps: int): boolean {
    "use inline";
    this.left -= steps;
    return this.left >= 0 || this.refill();
  }

  refill(this: Pinned<Work>): boolean {
    "use cold";
    const more2 = this.more;
    this.more = null as (() => usize) | null;
    const more = more2 !== null ? more2() : 0;
    this.left += more;
    return this.left >= 0;
  }
}

/** [`search`] finds no longer script in `work` steps: `pairs` rounds take `pairs` × (`difference` + `pairs`). */
function editsWithin(difference: usize, work: usize): usize {
  "use inline";
  const pairs = Math.trunc((isqrtUsize(difference * difference + 4 * work) - difference) / 2);
  return difference + 2 * pairs;
}

const MAX_SLOTS: usize = 1 << 20;

/** The hashes of the last few tokens of a sequence. */
class Grams implements Value {
  constructor(
    /** Of all tokens up to each of the last places. */
    readonly prefixes: Inline<Lasting<u64[]>, 32>,
    public end: usize,
  ) {}

  static new(): Grams {
    "use inline";
    const prefixes = filled32U64(0n);
    return new Grams(prefixes.slice(), 0);
  }

  push(this: Pinned<Grams>, token: u32): void {
    "use inline";
    const shifted = wrapU64(this.prefixes[this.end % 32] * GRAMS_BASE);
    this.end++;
    this.prefixes[this.end % 32] = wrapU64(shifted + (u64(token) + 1n));
  }

  /** The top bits are the best. `shift` is `BASE` to the power of `length`. */
  last(this: Pinned<Grams>, length: usize, shift: u64): u64 {
    "use inline";
    const before = this.prefixes[wrappingSub(this.end, length) % 32];
    const gram = wrapU64(this.prefixes[this.end % 32] - wrapU64(before * shift));
    return wrapU64(gram * GRAMS_BASE);
  }
}

const GRAMS_BASE: u64 = 0x9e3779b97f4a7c15n;

/**
 * How many tokens of `a` show that every script has more than `edits` edits, which are at least the difference of the
 * lengths.
 *
 * Consecutive tokens of `a` that `b` does not have within `edits` of the same place have an edit among them
 * (Ukkonen, "Approximate string-matching with q-grams and maximal matches", 1992).
 */
function readUntilFurtherThan(a: Lasting<u32[]>, b: Lasting<u32[]>, edits: usize): usize | null {
  if (Math.trunc(a.length / GRAMS[0]) <= edits) return null;
  const maxDeleted = Math.trunc((edits + a.length - b.length) / 2);
  const maxInserted = edits - maxDeleted;
  const shifts = wrappingPowU64(GRAMS_BASE, GRAMS[0] >>> 0);
  const shifts2 = wrappingPowU64(GRAMS_BASE, GRAMS[1] >>> 0);
  const shifts3 = wrappingPowU64(GRAMS_BASE, GRAMS[2] >>> 0);
  const shifts4 = wrappingPowU64(GRAMS_BASE, GRAMS[3] >>> 0);
  const shifts5 = wrappingPowU64(GRAMS_BASE, GRAMS[4] >>> 0);
  // By hash: the last place in `b` where such a gram ends. Sharing a slot only hides an edit.
  const slots = Math.min(nextPowerOfTwo(4 * 5 * (edits + 1)), MAX_SLOTS);
  const lastEnd = pinned(vecOf<u32>(filled<u32>(slots, 0)));
  const all: Lasting<usize[]> = [GRAMS[0], GRAMS[1], GRAMS[2], GRAMS[3], GRAMS[4]];
  const all2: Lasting<u64[]> = [shifts, shifts2, shifts3, shifts4, shifts5];
  const unused = u64((64 - ctz64(u64(slots))) >>> 0);
  const inA = pinned(Grams.new());
  const inB = pinned(Grams.new());
  let found: usize = 0;
  let sinceFound: usize = 0;
  for (const token of a) {
    inA.push(token);
    sinceFound++;
    const from = inB.end;
    const to = Math.min(b.length, inA.end + maxInserted);
    for (let i = from; i < to; i++) {
      const token = b[i];
      inB.push(token);
      for (let i2 = 0; i2 < 5; i2++) {
        const length = all[i2];
        const shift = all2[i2];
        lastEnd.room[usizeOf(inB.last(length, shift) >> unused)] = inB.end >>> 0;
      }
    }
    const longest = lastPositionFrom(0, 5, i => READ_UNTIL_FURTHER_THAN_TABLE[i] <= sinceFound);
    if (longest === null) continue;
    const end =
      lastEnd.room[
        usizeOf(inA.last(all[longest], all2[longest]) >> unused)
      ];
    if (end === 0 || end + maxDeleted < inA.end) {
      found += 1;
      sinceFound = 0;
      if (found > edits) return inA.end;
    }
  }
  return null;
}

const enum SearchKind {
  Found,
  TooFar,
  OutOfWork,
}
type Search =
  | { readonly kind: SearchKind.Found; readonly value: Pinned<Vec<boolean>> }
  | { readonly kind: SearchKind.TooFar }
  | { readonly kind: SearchKind.OutOfWork };

function scriptMark(
  self: Pinned<Vec<boolean>>,
  a: Lasting<u32[]>,
  b: Lasting<u32[]>,
  changedA: Lasting<boolean[]>,
  changedB: Lasting<boolean[]>,
): void {
  let x: usize = 0;
  let y: usize = 0;
  const all = self.all();
  for (let i = all.length - 1; i >= 0; i--) {
    const isInsertion = all[i];
    const matches = ElemCommonPrefix<u32>(subarray(a, x), subarray(b, y), atomEq);
    x += matches;
    y += matches;
    if (isInsertion) {
      changedB[y] = true;
      y++;
    } else {
      changedA[x] = true;
      x++;
    }
  }
}

/**
 * A script has as many edits as the lengths differ by, and some pairs of an insertion and a deletion. Each round
 * allows one more pair (Wu, Manber, Myers and Miller, "An O(NP) sequence comparison algorithm", 1990) and moves from
 * both sides to the goal, the diagonal k = x - y that has the end. A path that reaches the end of `a` or `b` gets to
 * the end of both in the same round, so no step leaves the grid.
 */
function search(a: Lasting<u32[]>, b: Lasting<u32[]>, maxEdits: usize, work: Pinned<Work>): Search {
  const difference = absDiff(a.length, b.length);
  if (maxEdits < difference) return { kind: SearchKind.TooFar };
  const spare = maxEdits - difference;
  const head = ElemCommonPrefix<u32>(a, b, atomEq);
  const a2 = subarray(a, head);
  const one = subarray(b, head);
  const maxPairs = Math.min(Math.min(Math.trunc(spare / 2), a2.length), one.length);
  const goal = a2.length - one.length;
  // By diagonal, from the outermost one of the round before to the goal: one more than the furthest x, so that 0
  // loses to every path.
  const diagonals = Math.max(a2.length - one.length, 0);
  const furthest = pinned(vecOf<u32>(filled<u32>(diagonals + 64, 0)));
  furthest.truncate(diagonals);
  const diagonals2 = Math.max(one.length - a2.length, 0);
  const furthest2 = pinned(vecOf<u32>(filled<u32>(diagonals2 + 64, 0)));
  // Each round adds a diagonal. A long list has work for few rounds, so with room for 64 it seldom has to move.
  furthest2.truncate(diagonals2);
  const trace: Gc<Ref<Pinned<Trace>>> = new Ref<Pinned<Trace>>(Trace.default());
  const end = maxPairs + 1;
  for (let i = 0; i < end; i++) {
    const deleted = furthest.length;
    const inserted = furthest2.length;
    if (!work.spend(deleted + inserted + 1)) return { kind: SearchKind.OutOfWork };
    const sweep = pinned(new Sweep(a2, one, work, trace.value));
    const x = sweep.run(furthest.all(), 0, 0 - inserted);
    let end2: u32 | null;
    if (x !== null) {
      const f = (below: u32): u32 | null => {
        const above = sweep.run_2(furthest2.all(), 0, deleted);
        if (above === null) return null;
        return sweep.run([above], below, goal);
      };
      end2 = f(x);
    } else {
      end2 = null;
    }
    if (end2 === null) return { kind: SearchKind.OutOfWork };
    if (end2 > a2.length) return { kind: SearchKind.Found, value: trace.value.backtrack(deleted, inserted) };
    furthest.push(end2);
    furthest2.push(end2);
  }
  return { kind: SearchKind.TooFar };
}

class Sweep implements Value {
  constructor(
    public a: Lasting<u32[]>,
    readonly b: Lasting<u32[]>,
    readonly work: Pinned<Work>,
    readonly trace: Pinned<Trace>,
  ) {}

  /**
   * The matches from `x` and `y` on. Not rare, but cold and out of line, or the loop of [`Self::run`] runs out of
   * registers.
   */
  slide(this: Pinned<Sweep>, x: usize, y: usize): u32 | null {
    "use cold";
    const matches = ElemCommonPrefix<u32>(subarray(this.a, x), subarray(this.b, y), atomEq);
    return this.work.spend(matches) ? matches >>> 0 : null;
  }

  /**
   * Steps the diagonals from `k` on in `DIRECTION`. Each reads from `furthest` what the round before found for the
   * diagonal after it, and writes its own result there. `last` is the result of the diagonal before `k`. Returns that
   * of the last one, or `None` if out of work.
   */
  run(this: Pinned<Sweep>, furthest: Lasting<u32[]>, last: u32, k: int): u32 | null {
    "use noinline";
    const a = this.a;
    const b = this.b;
    const count = Math.trunc((furthest.length + 64 - 1) / 64);
    for (let i = 0; i < count; i++) {
      const from = i * 64;
      const to = Math.min(i * 64 + 64, furthest.length);
      const diagonals = subarray(furthest, from, to);
      let word: u64 = 0n;
      for (let i2 = 0; i2 < diagonals.length; i2++) {
        const above = diagonals[i2];
        last = Math.max(above, (last + 1) >>> 0);
        // Appends `last == above`. This form compiles to a subtraction with borrow.
        word = wrapU64((wrapU64(word << 1n) | 1n) - u64(bitOf(last !== above)));
        const x = last - 1;
        const y = usizeOfInt(x - k);
        if (x < a.length && y < b.length) {
          const inA = a[x];
          const inB = b[y];
          if (inA === inB) {
            const slide = this.slide(x, y);
            if (slide === null) return null;
            last = (last + slide) >>> 0;
          }
        }
        diagonals[i2] = last;
        k++;
      }
      this.trace.push(word, diagonals.length);
    }
    return last;
  }

  /**
   * Steps the diagonals from `k` on in `DIRECTION`. Each reads from `furthest` what the round before found for the
   * diagonal after it, and writes its own result there. `last` is the result of the diagonal before `k`. Returns that
   * of the last one, or `None` if out of work.
   */
  run_2(this: Pinned<Sweep>, furthest: Lasting<u32[]>, last: u32, k: int): u32 | null {
    "use noinline";
    const a = this.a;
    const b = this.b;
    const count = Math.trunc((furthest.length + 64 - 1) / 64);
    for (let i = 0; i < count; i++) {
      const from = i * 64;
      const to = Math.min(i * 64 + 64, furthest.length);
      const diagonals = subarray(furthest, from, to);
      let word: u64 = 0n;
      for (let i2 = 0; i2 < diagonals.length; i2++) {
        const below = diagonals[i2];
        const above = last;
        last = Math.max(above, (below + 1) >>> 0);
        // Appends `last == above`. This form compiles to a subtraction with borrow.
        word = wrapU64((wrapU64(word << 1n) | 1n) - u64(bitOf(last !== above)));
        const x = last - 1;
        const y = usizeOfInt(x - k);
        if (x < a.length && y < b.length) {
          const inA = a[x];
          const inB = b[y];
          if (inA === inB) {
            const slide = this.slide(x, y);
            if (slide === null) return null;
            last = (last + slide) >>> 0;
          }
        }
        diagonals[i2] = last;
        k += -1;
      }
      this.trace.push(word, diagonals.length);
    }
    return last;
  }
}

/** For each step of [`search`], whether it is an insertion. */
class Trace implements Value {
  constructor(
    /** From the highest bit of each. */
    readonly words: Inline<Pinned<Vec<u64>>>,
    public bits: usize,
  ) {}

  static default(): Trace {
    return new Trace(new Vec<u64>(), 0);
  }

  /** The lowest `count` bits of `word`, 1 to 64. */
  push(this: Pinned<Trace>, word: u64, count: usize): void {
    const word2 = wrapU64(word << u64(64 - count));
    const used = this.bits % 64;
    this.bits += count;
    const last = this.words.length - 1;
    if (this.words.length > 0 && used > 0) {
      this.words.room[last] |= word2 >> u64(used);
      if (used + count > 64) {
        this.words.push(wrapU64(word2 << u64(64 - used)));
        return;
      }
      return;
    }
    this.words.push(word2);
  }

  /** From the end, which is the last step. */
  backtrack(this: Pinned<Trace>, deleted: usize, inserted: usize): Vec<boolean> {
    // How many diagonals the round has below and above the goal, and how far the path is from the goal.
    let below = deleted;
    let above = inserted;
    let k: int = 0;
    let start: int = this.bits - (below + above + 1);
    const end = deleted + inserted;
    const all = pinned(new Vec<boolean>());
    all.reserve(end);
    for (let i = 0; i < end; i++) {
      const at = usizeOfInt(start + below + (k < 0 ? k : above - k));
      const isInsertion = wrapU64(this.words.room[Math.trunc(at / 64)] << u64(at % 64)) >> 63n === 1n;
      if (k !== 0 && isInsertion === k < 0) {
        below -= 1;
        above -= 1;
        start -= below + above + 1;
      }
      k += isInsertion ? 1 : -1;
      all.push(isInsertion);
    }
    return all.moved();
  }
}

class Room64U16 implements Value {
  constructor(readonly all: Inline<Lasting<u16[]>, 64>) {}
}

/** The class, and above four bits for it the one with which a word goes on, or 15 */
export function classAndNext(unit: u32): u8 {
  const [class_, next] = classOf_258(unit);
  return class_ | ((next ?? 15) << 4);
}
