"use on demand";
import {
  Buf,
  countChar,
  fourBytes,
  hasByte,
  indexOfAnyChar,
  indexOfChar,
  indexOfNotChar,
  lastIndexOfAnyChar,
  lastIndexOfChar,
  listed,
  memmem,
  memrmem,
  orderOfBytes,
  zeros,
} from "../../../rust/buf.ts";
import { type Bytes, NOTHING, endsWith, isAsciiAlphanumeric, isAsciiHexDigit, isSame, lower, startsWith } from "../../../rust/bytes.ts";
import { Ref, USIZE_MAX, failsWith, failureOf, orderOf, unreachable } from "../../../rust/core.ts";
import { Formatter, isAsciiCode, orderOfOptions } from "../../../rust/formatting.ts";
import {
  indexOfNeedsEscapeForJavascriptString,
  indexOfNewlineOrNonAscii,
  indexOfSpaceOrNewlineOrNonAscii,
  isSameInAnyCase,
} from "../../../rust/highway.ts";
import { allFrom, anyFrom, lastPositionFrom } from "../../../rust/lists.ts";
import { type SliceOf, Vec, orderOfAll, pinned, reversePart, roomy, sortPart } from "../../../rust/vec.ts";
import { isUtf8 } from "../../../simd/utf8.ts";
import { bitOf, ch, int, latin1, letters, subarray } from "dough";
import {
  DecodedUtf8Kind,
  OfI32,
  decodeWtf8RuneT,
  decodeWtf8RuneTMultibyte,
  nonAsciiToUtf16Alloc,
  unicodeDraftUtf8ToLatin1,
} from "../../ahead.ts";
import {
  boundedArrayAlignedAsMutSlice,
  boundedArrayAlignedAsSlice,
  boundedArrayAlignedDefault,
  boundedArrayAlignedExtendFromSlice,
  boundedArrayAlignedPush,
} from "../bounded-array.ts";
import { ThrownErrorError } from "../error.ts";
import { HEX_DECODE_TABLE, HEX_INVALID, hex2Lower, hex2Upper, hexDigitValue } from "../fmt.ts";
import {
  appendWith,
  decodeWtf16Raw,
  encodeSurrogatePair,
  encodeWtf8Rune,
  firstNonAsciiUsize,
  toUtf8Alloc,
  u8IndexOfUnit,
  u8LastIndexOfUnit,
  wtf8ByteSequenceLength,
  wtf8ByteSequenceLengthWithInvalid,
} from "../index.ts";
import type { DecodedUtf8 } from "./immutable/unicode.ts";
import { wtf8DecodedUnits } from "./immutable/wtf8-text.ts";
import { isIdentifierContinue, isIdentifierStart, writePreQuotedString } from "./index.ts";
import { vecWriteAll, zStrFromBuf } from "../util.ts";
import { u8NePartialEq } from "../../common/answers.ts";
import { ThrownDecodeHexError, ThrownOverflowError } from "../../common/records.ts";
import type { BoundedArrayAligned } from "../../model/core/bounded-array.ts";
import { BorrowedBuf } from "../../model/core/io/borrowed-buf.ts";
import { decodeHex } from "../../model/highway.ts";
import { WithUtf16Len, WithUtf8Len, withErrorsLe_196, withErrorsLe_230 } from "../../simdutf-sys/simdutf.ts";

const HEX_DECODE_TABLE_AT_HAND: Inline<Bytes, 256> = HEX_DECODE_TABLE.slice();
const WHITESPACE_CHARS_TABLE: Bytes = listed([ch(" "), 9, 10, 13, 11, 12]);

function u8HexByte(self: u8): u8 {
  return self;
}

/** `\w` of a regular expression without flags. */
export function isRegexpWordByte(byte: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(byte) || byte === ch("_");
}

/** `CodepointIterator` — yields WTF-8 codepoints with byte-width. */
export class NewCodePointIterator implements Value {
  constructor(readonly bytes: Bytes) {}

  static init(bytes: Bytes): NewCodePointIterator {
    return new NewCodePointIterator(bytes);
  }

  /** True iff any byte in `slice` begins a multi-byte WTF-8 sequence. */
  static needsUtf8Decoding(slice: Bytes): boolean {
    "use inline";
    let i: usize = 0;
    while (i < slice.length) {
      const cpLen = wtf8ByteSequenceLength(slice[i]);
      if (cpLen === 0) return false;
      if (cpLen === 1) i++;
      else return true;
    }
    return false;
  }

  /** Cursor advance. Returns `false` at end. */
  next(cursor: Ref<Cursor>): boolean {
    "use inline";
    const bytes = this.bytes;
    const pos = cursor.value.i + cursor.value.width;
    if (pos >= bytes.length) return false;
    // `pos < bytes.len()` checked immediately above; LLVM elides both
    // the slice and index bounds checks.
    const tail = bytes.subarray(pos);
    const first = tail[0];
    cursor.value = cursor.value.withI(pos >>> 0);
    // ASCII fast path — the overwhelmingly common case for JS source
    // (identifiers, escape-free strings).
    if (first < 128) {
      cursor.value = cursor.value.withC(first);
      cursor.value = cursor.value.withWidth(1);
      return true;
    }
    const len = wtf8ByteSequenceLength(first);
    // `take ∈ 1..=4` clamped to the remaining length.
    const take = Math.min(len, tail.length);
    const buf = zeros(4);
    buf.set(tail.subarray(0, take));
    const cp = decodeWtf8RuneT<i32, typeof OfI32>(buf, len, -1, OfI32);
    if (cp === -1) {
      cursor.value = cursor.value.withC(UNICODE_REPLACEMENT);
      cursor.value = cursor.value.withWidth(1);
    } else {
      cursor.value = cursor.value.withC(cp);
      cursor.value = cursor.value.withWidth(len);
    }
    return true;
  }
}

export class Cursor implements Value {
  constructor(
    readonly i: u32,
    readonly width: u8,
    readonly c: i32,
  ) {}

  withI(value: u32): Cursor {
    "use inline";
    return new Cursor(value, this.width, this.c);
  }

  withC(value: i32): Cursor {
    "use inline";
    return new Cursor(this.i, this.width, value);
  }

  withWidth(value: u8): Cursor {
    "use inline";
    return new Cursor(this.i, value, this.c);
  }

  static default(): Cursor {
    return new Cursor(0, 0, 0);
  }
}

/**
 * Fused
 * "must I quote this import/export alias?" predicate for `js_printer`.
 *
 * Returns `true` if `text` is empty, OR any codepoint is non-BMP (>U+FFFF,
 * even if a valid identifier char), OR the codepoint sequence is not a
 * valid ECMAScript IdentifierName.
 */
export function containsNonBmpCodePointOrIsInvalidIdentifier(text: Bytes): boolean {
  const iter = NewCodePointIterator.init(text);
  let curs = Cursor.default();
  const ref = new Ref<Cursor>(curs);
  const result = iter.next(ref);
  curs = ref.value;
  if (!result) return true;
  if (curs.c > 0xffff || !isIdentifierStart(curs.c >>> 0)) return true;
  for (;;) {
    const ref = new Ref<Cursor>(curs);
    const result = iter.next(ref);
    curs = ref.value;
    if (!result) break;
    if (curs.c > 0xffff || !isIdentifierContinue(curs.c >>> 0)) return true;
  }
  return false;
}

/**
 * Peek `n` WTF-8 codepoints from `bytes[at..]` and return the spanning slice
 * `bytes[at..end]`. Codepoint width is `wtf8ByteSequenceLengthWithInvalid`
 * (invalid lead byte → 1). Stops early at EOF or a truncated trailing sequence,
 * returning the slice up to the last complete codepoint boundary.
 *
 * Shared body of `js_parser::Lexer.peek`.
 */
export function peekNCodepointsWtf8(bytes: Bytes, at: usize, n: usize): Bytes {
  "use inline";
  let end: usize = at;
  for (let i = 0; i < n; i++) {
    if (end >= bytes.length) break;
    const cpLen = wtf8ByteSequenceLengthWithInvalid(bytes[end]);
    if (end + cpLen > bytes.length) break;
    end += cpLen;
  }
  return bytes.subarray(at, end);
}

/**
 * Non-ASCII tail of `next_codepoint`. Kept out-of-line so the hot
 * ASCII path stays small enough to inline into every `step()` site.
 *
 * `#[cold]` is required: with fat LTO + `codegen-units = 1`, LLVM's
 * single-caller heuristic merges an `#[inline(never)]`-only callee back
 * into its sole caller, which then makes `next_codepoint` too large to
 * inline into `next()` (perf showed it as a separate ~2.6% symbol with
 * the multibyte decode folded in). `cold` parks this in `.text.unlikely`
 * and survives LTO's IPO inliner.
 */
export function nextCodepointMultibyte(contents: Bytes, current: Ref<usize>, first: u8): i32 {
  "use cold";
  const len = contents.length;
  const cpLen = wtf8ByteSequenceLengthWithInvalid(first);
  const avail = len - current.value;
  // The ASCII fast path above handled `first < 0x80`; here `first >= 0x80` but `cpLen`
  // may still be 1 for invalid lead bytes (0x80-0xBF, 0xF8-0xFF) — those must yield the
  // raw byte, NOT the EOF sentinel, so the main lex loop falls through to its syntax-error
  // arm instead of silently emitting TEndOfFile mid-stream.
  let codePoint: i32;
  if (cpLen === 1) {
    codePoint = first;
  } else if (avail < cpLen) {
    // truncated multibyte at EOF
    codePoint = -1;
  } else {
    const quad = zeros(4);
    const by = current.value;
    quad.set(contents.subarray(by, by + cpLen));
    codePoint = decodeWtf8RuneTMultibyte(quad, cpLen, UNICODE_REPLACEMENT, OfI32);
  }
  current.value += codePoint !== UNICODE_REPLACEMENT ? cpLen : 1;
  return codePoint;
}

/** Strip a leading UTF-8 BOM (`EF BB BF`) if present. */
export function withoutUtf8Bom(bytes: Bytes): Bytes {
  "use inline";
  if (bytes.length >= 3 && bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191) return bytes.subarray(3);
  return bytes;
}

/** memmem — `highway_memmem` (HWY_DYNAMIC_DISPATCH MemMemImpl), same on all platforms. */
function immutableMemmem(haystack: Bytes, needle: Bytes): usize | null {
  return memmem(haystack, needle);
}

export const enum Encoding {
  Ascii,
  Utf8,
  Latin1,
  Utf16,
}

export function containsChar(self_: Bytes, char: u8): boolean {
  "use inline";
  return immutableIndexOfChar(self_, char) !== null;
}

export function contains(self_: Bytes, str: Bytes): boolean {
  return indexOf(self_, str) !== null;
}

/** The kernels compare against at most this many set bytes per pass. */
const ANY_CHAR_SET_MAX: usize = 16;

/**
 * Index of the first byte in `slice` that appears in `chars` (SIMD via
 * highway). Returns `usize` (unlike the `u32`-returning single-char
 * scanners above) so callers can index with the result directly.
 */
export function indexOfAny(slice: Bytes, chars: Bytes): usize | null {
  switch (chars.length) {
    case 0:
      return null;
    case 1:
      return indexOfCharUsize(slice, chars[0]);
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 16:
      return indexOfAnyChar(slice, chars);
    default: {
      // Larger sets (none today): one pass per 16-byte chunk, earliest hit wins.
      const count = Math.trunc((chars.length + ANY_CHAR_SET_MAX - 1) / ANY_CHAR_SET_MAX);
      let best: usize | null = null;
      let top: usize | null = null;
      for (let i = 0; i < count; i++) {
        const set = chars.subarray(i * ANY_CHAR_SET_MAX, Math.min(i * ANY_CHAR_SET_MAX + ANY_CHAR_SET_MAX, chars.length));
        const index = indexOfAny(slice, set);
        if (index === null) continue;
        if (top === null || orderOf(index, top) < 0) {
          best = index;
          top = index;
        }
      }
      return best;
    }
  }
}

/** `indexOfAny` starting at `startIndex`; the result is absolute. */
export function indexOfAnyPos(slice: Bytes, chars: Bytes, startIndex: usize): usize | null {
  "use inline";
  if (startIndex >= slice.length) return null;
  const index = indexOfAny(slice.subarray(startIndex), chars);
  return index !== null ? index + startIndex : null;
}

/** Index of the last byte in `slice` that appears in `chars` (SIMD via highway). */
export function lastIndexOfAny(slice: Bytes, chars: Bytes): usize | null {
  switch (chars.length) {
    case 0:
      return null;
    case 1:
      return immutableLastIndexOfChar(slice, chars[0]);
    case 2:
    case 3:
    case 4:
    case 5:
    case 6:
    case 7:
    case 8:
    case 9:
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
    case 15:
    case 16:
      return lastIndexOfAnyChar(slice, chars);
    default: {
      const count = Math.trunc((chars.length + ANY_CHAR_SET_MAX - 1) / ANY_CHAR_SET_MAX);
      let best: usize | null = null;
      let top: usize | null = null;
      for (let i = 0; i < count; i++) {
        const set = chars.subarray(i * ANY_CHAR_SET_MAX, Math.min(i * ANY_CHAR_SET_MAX + ANY_CHAR_SET_MAX, chars.length));
        const lastIndex = lastIndexOfAny(slice, set);
        if (lastIndex === null) continue;
        if (top === null || orderOf(lastIndex, top) >= 0) {
          best = lastIndex;
          top = lastIndex;
        }
      }
      return best;
    }
  }
}

/** Whether any byte of `slice` appears in `chars` (SIMD via highway). */
export function containsAny(slice: Bytes, chars: Bytes): boolean {
  return indexOfAny(slice, chars) !== null;
}

/**
 * https://docs.npmjs.com/cli/v8/configuring-npm/package-json
 * - The name must be less than or equal to 214 characters. This includes the scope for scoped packages.
 * - The names of scoped packages can begin with a dot or an underscore. This is not permitted without a scope.
 * - New packages must not have uppercase letters in the name.
 * - The name ends up being part of a URL, an argument on the command line, and
 *   a folder name. Therefore, the name can't contain any non-URL-safe
 *   characters.
 */
export function isNpmPackageName(target: Bytes): boolean {
  "use inline";
  if (target.length > 214) return false;
  return isNpmPackageNameIgnoreLength(target);
}

export function isNpmPackageNameIgnoreLength(target: Bytes): boolean {
  if (target.length === 0) return false;
  const x = target[0];
  let scoped: boolean;
  switch (x) {
    case ch("A"):
    case ch("B"):
    case ch("C"):
    case ch("D"):
    case ch("E"):
    case ch("F"):
    case ch("G"):
    case ch("H"):
    case ch("I"):
    case ch("J"):
    case ch("K"):
    case ch("L"):
    case ch("M"):
    case ch("N"):
    case ch("O"):
    case ch("P"):
    case ch("Q"):
    case ch("R"):
    case ch("S"):
    case ch("T"):
    case ch("U"):
    case ch("V"):
    case ch("W"):
    case ch("X"):
    case ch("Y"):
    case ch("Z"):
    case ch("a"):
    case ch("b"):
    case ch("c"):
    case ch("d"):
    case ch("e"):
    case ch("f"):
    case ch("g"):
    case ch("h"):
    case ch("i"):
    case ch("j"):
    case ch("k"):
    case ch("l"):
    case ch("m"):
    case ch("n"):
    case ch("o"):
    case ch("p"):
    case ch("q"):
    case ch("r"):
    case ch("s"):
    case ch("t"):
    case ch("u"):
    case ch("v"):
    case ch("w"):
    case ch("x"):
    case ch("y"):
    case ch("z"):
    case ch("0"):
    case ch("1"):
    case ch("2"):
    case ch("3"):
    case ch("4"):
    case ch("5"):
    case ch("6"):
    case ch("7"):
    case ch("8"):
    case ch("9"):
    case ch("$"):
    case ch("-"):
      // Old packages may have capital letters
      scoped = false;
      break;
    case ch("@"):
      scoped = true;
      break;
    default:
      return false;
  }
  let slashIndex: usize = 0;
  const count = target.length - 1;
  for (let i = 0; i < count; i++) {
    const c = target[1 + i];
    switch (c) {
      case ch("A"):
      case ch("B"):
      case ch("C"):
      case ch("D"):
      case ch("E"):
      case ch("F"):
      case ch("G"):
      case ch("H"):
      case ch("I"):
      case ch("J"):
      case ch("K"):
      case ch("L"):
      case ch("M"):
      case ch("N"):
      case ch("O"):
      case ch("P"):
      case ch("Q"):
      case ch("R"):
      case ch("S"):
      case ch("T"):
      case ch("U"):
      case ch("V"):
      case ch("W"):
      case ch("X"):
      case ch("Y"):
      case ch("Z"):
      case ch("a"):
      case ch("b"):
      case ch("c"):
      case ch("d"):
      case ch("e"):
      case ch("f"):
      case ch("g"):
      case ch("h"):
      case ch("i"):
      case ch("j"):
      case ch("k"):
      case ch("l"):
      case ch("m"):
      case ch("n"):
      case ch("o"):
      case ch("p"):
      case ch("q"):
      case ch("r"):
      case ch("s"):
      case ch("t"):
      case ch("u"):
      case ch("v"):
      case ch("w"):
      case ch("x"):
      case ch("y"):
      case ch("z"):
      case ch("0"):
      case ch("1"):
      case ch("2"):
      case ch("3"):
      case ch("4"):
      case ch("5"):
      case ch("6"):
      case ch("7"):
      case ch("8"):
      case ch("9"):
      case ch("-"):
      case ch("_"):
      case ch("."):
        break;
      case ch("/"):
        // Old packages may have capital letters
        if (!scoped) return false;
        if (slashIndex > 0) return false;
        slashIndex = i + 1;
        break;
      case ch("!"):
      case ch("~"):
      case ch("*"):
      case ch("'"):
      case ch("("):
      case ch(")"):
        // issue#7045, package "@~3/svelte_mount"
        // https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/encodeURIComponent#description
        // It escapes all characters except: A–Z a–z 0–9 - _ . ! ~ * ' ( )
        if (!scoped || slashIndex > 0) return false;
        break;
      default:
        return false;
    }
  }
  return !scoped || (slashIndex > 0 && slashIndex + 1 < target.length);
}

export function indexEqualAny(in_: Lasting<Bytes[]>, target: Bytes): usize | null {
  "use inline";
  for (let i = 0; i < in_.length; i++) {
    const str = in_[i];
    if (isSame(str, target)) return i;
  }
  return null;
}

export function repeatingAlloc(count: usize, char: u8): Bytes {
  "use inline";
  // allocator param dropped (global mimalloc).
  const buffer = pinned(Buf.filled(count, char));
  return buffer.bytes();
}

export function indexOfCharNeg(self_: Bytes, char: u8): i32 {
  "use inline";
  const i = indexOfCharUsize(self_, char);
  if (i !== null) return i;
  return -1;
}

/** Returns last index of `char` before a character `before`. */
export function lastIndexBeforeChar(in_: Bytes, char: u8, before: u8): usize | null {
  const beforePos = immutableIndexOfChar(in_, before) ?? in_.length;
  return immutableLastIndexOfChar(in_.subarray(0, beforePos), char);
}

export function immutableLastIndexOfChar(self_: Bytes, char: u8): usize | null {
  return lastIndexOfChar(self_, char);
}

/** Width-generic `lastIndexOfChar`. */
export function lastIndexOfCharT(self_: Bytes, char: u8): usize | null {
  return u8LastIndexOfUnit(self_, char);
}

/** Start index of the last occurrence of `str`. Empty needle → `Some(len)`. */
export function lastIndexOf(self_: Bytes, str: Bytes): usize | null {
  return memrmem(self_, str);
}

export function indexOf(self_: Bytes, str: Bytes): usize | null {
  const selfLen = self_.length;
  const strLen = str.length;
  // > Both old and new libc's have the bug that if needle is empty,
  // > haystack-1 (instead of haystack) is returned. And glibc 2.0 makes it
  // > worse, returning a pointer to the last byte of haystack. This is fixed
  // > in glibc 2.1.
  if (selfLen === 0 || strLen === 0 || selfLen < strLen) return null;
  if (strLen === 1) return indexOfCharUsize(self_, str[0]);
  const i = immutableMemmem(self_, str);
  if (i === null) return null;
  return i;
}

export function split(self_: Bytes, delimiter: Bytes): Pinned<SplitIterator> {
  return new SplitIterator(self_, 0, delimiter);
}

/** `str::splitOnce` for bytes: the text before and after the first `delimiter`. */
export function splitOnceChar(self_: Bytes, delimiter: u8): [Bytes, Bytes] | null {
  "use inline";
  const i = indexOfCharUsize(self_, delimiter);
  if (i === null) return null;
  return [self_.subarray(0, i), self_.subarray(i + 1)];
}

/** `str::rsplitOnce` for bytes: the text before and after the last `delimiter`. */
export function rsplitOnceChar(self_: Bytes, delimiter: u8): [Bytes, Bytes] | null {
  "use inline";
  const i = immutableLastIndexOfChar(self_, delimiter);
  if (i === null) return null;
  return [self_.subarray(0, i), self_.subarray(i + 1)];
}

/**
 * `str::splitOnce` for bytes with a multi-byte delimiter. An empty
 * delimiter never matches.
 */
export function splitOnce(self_: Bytes, delimiter: Bytes): [Bytes, Bytes] | null {
  "use inline";
  const i = indexOf(self_, delimiter);
  if (i === null) return null;
  return [self_.subarray(0, i), self_.subarray(i + delimiter.length)];
}

/**
 * `str::rsplitOnce` for bytes with a multi-byte delimiter. An empty
 * delimiter never matches.
 */
export function rsplitOnce(self_: Bytes, delimiter: Bytes): [Bytes, Bytes] | null {
  "use inline";
  if (delimiter.length === 0) return null;
  const i = lastIndexOf(self_, delimiter);
  if (i === null) return null;
  return [self_.subarray(0, i), self_.subarray(i + delimiter.length)];
}

export class SplitIterator implements Value {
  constructor(
    public buffer: Bytes,
    public index: usize | null,
    readonly delimiter: Bytes,
  ) {}

  moved(): SplitIterator {
    return new SplitIterator(this.buffer, this.index, this.delimiter);
  }

  clone(this: Pinned<SplitIterator>): SplitIterator {
    return new SplitIterator(this.buffer, this.index, this.delimiter);
  }

  /** Returns a slice of the next field, or null if splitting is complete. */
  next(this: Pinned<SplitIterator>): Bytes | null {
    const start = this.index;
    if (start === null) return null;
    const delimStart = indexOf(this.buffer.subarray(start), this.delimiter);
    let end: usize;
    if (delimStart !== null) {
      const del = delimStart + start;
      this.index = del + this.delimiter.length;
      end = delimStart + start;
    } else {
      this.index = null;
      end = this.buffer.length;
    }
    return this.buffer.subarray(start, end);
  }

  iteratorNext(this: Pinned<SplitIterator>): Bytes | null {
    return this.next();
  }
}

export function isNonEmptyField(s: Bytes): boolean {
  return s.length !== 0;
}

/**
 * `<[u8]>::split` with a multi-byte predicate — `s.split(|b| b == x || b == y)`
 * — as a highway scan: every byte that appears in `chars` is a delimiter.
 */
export function splitAny(self_: Bytes, chars: Bytes): Pinned<SplitAnyIterator> {
  return new SplitAnyIterator(self_, 0, chars);
}

export class SplitAnyIterator implements Value {
  constructor(
    public buffer: Bytes,
    public index: usize | null,
    readonly chars: Bytes,
  ) {}

  next(this: Pinned<SplitAnyIterator>): Bytes | null {
    const start = this.index;
    if (start === null) return null;
    const i = indexOfAny(this.buffer.subarray(start), this.chars);
    let end: usize;
    if (i !== null) {
      this.index = start + i + 1;
      end = start + i;
    } else {
      this.index = null;
      end = this.buffer.length;
    }
    return this.buffer.subarray(start, end);
  }
}

/** `<[u8]>::rsplit` — fields of `self_` separated by `delimiter`, last to first. */
export function rsplit(self_: Bytes, delimiter: Bytes): Pinned<RSplitIterator> {
  return new RSplitIterator(self_, self_.length, delimiter);
}

export class RSplitIterator implements Value {
  constructor(
    public buffer: Bytes,
    public end: usize | null,
    readonly delimiter: Bytes,
  ) {}

  next(this: Pinned<RSplitIterator>): Bytes | null {
    const end = this.end;
    if (end === null) return null;
    if (this.delimiter.length === 0) {
      this.end = null as usize | null;
      return this.buffer.subarray(0, end);
    }
    const i = lastIndexOf(this.buffer.subarray(0, end), this.delimiter);
    let start: usize;
    if (i !== null) {
      this.end = i as usize | null;
      start = i + this.delimiter.length;
    } else {
      this.end = null;
      start = 0;
    }
    return this.buffer.subarray(start, end);
  }
}

export function cat(first: Bytes, second: Bytes): Bytes {
  "use inline";
  // allocator param dropped (global mimalloc).
  const out = pinned(new Buf(first.length + second.length));
  out.add(first);
  out.add(second);
  return out.bytes();
}

/**
 * Single-pass `copyLowercase` that avoids the copy when `in_` has no ASCII
 * uppercase byte: returns `in_` unchanged and leaves `out` UNTOUCHED.
 * Otherwise writes the lowercased bytes into `out[..in_.len()]` and returns
 * that prefix. Both borrows share `'a` so the return may alias either.
 */
export function copyLowercaseIfNeeded(in_: Bytes, out: Bytes): Bytes {
  let inSlice = in_;
  let outOff: usize = 0;
  let any_: boolean = false;
  outer: for (;;) {
    for (let i = 0; i < inSlice.length; i++) {
      const c = inSlice[i];
      if (c >= 65 && c <= 90) {
        out.set(inSlice.subarray(0, i), outOff);
        out[outOff + i] = lower(c);
        const end = i + 1;
        inSlice = inSlice.subarray(end);
        outOff += end;
        any_ = true;
        continue outer;
      }
    }
    if (any_) out.set(inSlice, outOff);
    break;
  }
  if (any_) return out.subarray(0, in_.length);
  return in_;
}

/**
 * Copy a string into a buffer
 * Return the copied version
 */
export function copy(buf: Bytes, src: Bytes): Bytes {
  "use inline";
  const len = Math.min(buf.length, src.length);
  if (len > 0) buf.set(src.subarray(0, len));
  return buf.subarray(0, len);
}

/** Copies `src` into `buf` to NUL-terminate it. `null` if it does not fit. */
export function copyZ(buf: Bytes, src: Bytes): Bytes | null {
  const at = src.length;
  if (at >= buf.length) return null;
  buf[at] = 0;
  buf.set(src);
  return zStrFromBuf(buf, src.length);
}

/** startsWith except it checks for non-empty strings */
export function hasPrefix(self_: Bytes, str: Bytes): boolean {
  "use inline";
  return str.length !== 0 && immutableStartsWith(self_, str);
}

export function immutableStartsWith(self_: Bytes, str: Bytes): boolean {
  "use inline";
  if (str.length > self_.length) return false;
  return isSame(self_.subarray(0, str.length), str);
}

/**
 * Transliterated from:
 * https://github.com/rust-lang/rust/blob/91376f416222a238227c84a848d168835ede2cc3/library/core/src/str/mod.rs#L188
 */
export function isOnCharBoundary(self_: Bytes, idx: usize): boolean {
  "use inline";
  // 0 is always ok.
  // Test for 0 explicitly so that it can optimize out the check
  // easily and skip reading string data for that case.
  // Note that optimizing `this.get(..idx)` relies on this.
  if (idx === 0) return true;
  // For `idx >= self.len` we have two options:
  //
  // - idx == self.len
  //   Empty strings are valid, so return true
  // - idx > self.len
  //   In this case return false
  //
  // The check is placed exactly here, because it improves generated
  // code on higher opt-levels. See PR #84751 for more details.
  if (idx >= self_.length) return idx === self_.length;
  return isUtf8CharBoundary(self_[idx]);
}

export function isUtf8CharBoundary(c: u8): boolean {
  "use inline";
  // This is bit magic equivalent to: b < 128 || b >= 192
  return (c << 24) >> 24 >= -64;
}

/** Longest prefix of `self_` within `maxLen` bytes that does not split a UTF-8 sequence. */
export function truncateToCharBoundary(self_: Bytes, maxLen: usize): Bytes {
  if (self_.length <= maxLen) return self_;
  let end: usize = maxLen;
  while (!isOnCharBoundary(self_, end)) end--;
  return self_.subarray(0, end);
}

export function startsWithCaseInsensitiveAscii(self_: Bytes, prefix: Bytes): boolean {
  "use inline";
  return self_.length >= prefix.length && isSameInAnyCase(self_.subarray(0, prefix.length), prefix, false);
}

export function immutableEndsWith(self_: Bytes, str: Bytes): boolean {
  "use inline";
  return str.length === 0 || endsWith(self_, str);
}

export function startsWithChar(self_: Bytes, char: u8): boolean {
  "use inline";
  return self_.length !== 0 && self_[0] === char;
}

export function endsWithChar(self_: Bytes, char: u8): boolean {
  "use inline";
  return self_.length !== 0 && self_[self_.length - 1] === char;
}

export function endsWithAny(self_: Bytes, str: Bytes): boolean {
  "use inline";
  const end = self_[self_.length - 1];
  for (const char of str) if (char === end) return true;
  return false;
}

export function eqlAnyComptime(self_: Bytes, list: Lasting<Bytes[]>): boolean {
  return list.some(other => isSame(other, self_));
}

/**
 * Count the occurrences of a character in an ASCII byte array
 * uses SIMD
 */
export function immutableCountChar(self_: Bytes, char: u8): usize {
  return countChar(self_, char);
}

/**
 * `std.mem.count` — number of non-overlapping occurrences of `needle`.
 * An empty needle counts as zero occurrences.
 */
export function count(self_: Bytes, needle: Bytes): usize {
  const n = needle.length;
  if (n === 0) return 0;
  if (n === 1) return immutableCountChar(self_, needle[0]);
  let total: usize = 0;
  let rest = self_;
  for (;;) {
    const i = immutableMemmem(rest, needle);
    if (i === null) break;
    total++;
    rest = rest.subarray(i + n);
  }
  return total;
}

export function eqlComptime(self_: Bytes, alt: Bytes): boolean {
  return isSame(self_, alt);
}

export function eqlComptimeUtf16(self_: Lasting<u16[]>, alt: Bytes): boolean {
  "use inline";
  // Compare bytewise, widening each ASCII byte of `alt` on the fly — avoids
  // materializing (and leaking) a `&'static [u16]`. All call sites pass
  // ASCII literals.
  if (self_.length !== alt.length) return false;
  const count = Math.min(self_.length, alt.length);
  return allFrom(0, count, i => self_[i] === alt[i]);
}

export function hasPrefixComptime(self_: Bytes, alt: Bytes): boolean {
  return startsWith(self_, alt);
}

export function hasSuffixComptime(self_: Bytes, alt: Bytes): boolean {
  return endsWith(self_, alt);
}

export function eqlCaseInsensitiveAsciiIgnoreLength(a: Bytes, b: Bytes): boolean {
  return isSameInAnyCase(a, b, false);
}

/**
 * The triple-`i` typo spelling is kept deliberately; both spellings are
 * reachable from existing call sites until the next typo sweep.
 */
export function eqlCaseInsensitiveAsciiiCheckLength(a: Bytes, b: Bytes): boolean {
  return isSameInAnyCase(a, b, true);
}

export function eqlCaseInsensitiveT(a: Bytes, b: Bytes): boolean {
  "use inline";
  if (a.length !== b.length || a.length === 0) return false;
  return eqlCaseInsensitiveAsciiIgnoreLength(a, b);
}

function hasPrefixCaseInsensitiveT(str: Bytes, prefix: Bytes): boolean {
  if (str.length < prefix.length) return false;
  return eqlCaseInsensitiveT(str.subarray(0, prefix.length), prefix);
}

export function hasPrefixCaseInsensitive(str: Bytes, prefix: Bytes): boolean {
  return hasPrefixCaseInsensitiveT(str, prefix);
}

export function append(self_: Bytes, other: Bytes): Bytes {
  "use inline";
  const buf = pinned(new Buf(self_.length + other.length));
  buf.add(self_);
  buf.add(other);
  return buf.bytes();
}

/**
 * Returns a substring starting at `start` up to the end of the string.
 * If `start` is greater than the string's length, returns an empty string.
 */
export function substring(self_: Bytes, start: usize | null, stop: usize | null): Bytes {
  "use inline";
  const sta = start ?? 0;
  const sto = stop ?? self_.length;
  return self_.subarray(Math.min(sta, self_.length), Math.min(sto, self_.length));
}

/**
 * Index of the first non-ASCII byte in `slice`, or `null` if all-ASCII.
 * Thin `u32` view over the simdutf-backed `firstNonAsciiUsize`.
 */
export function firstNonAscii(slice: Bytes): u32 | null {
  "use inline";
  const nonAsciiUsize = firstNonAsciiUsize(slice);
  return nonAsciiUsize !== null ? nonAsciiUsize >>> 0 : null;
}

/**
 * `bun.strings.isValidUTF8` — SIMD-validated UTF-8 check.
 * Wraps `simdutf::validate::utf8`; the gated `unicode_draft` adds a
 * `bun.FeatureFlags.use_simdutf` toggle + scalar fallback.
 */
export function isValidUtf8(slice: Bytes): boolean {
  return isUtf8(slice);
}

/**
 * SIMD-validated `&str` view of `bytes`; `null` if not valid UTF-8.
 *
 * This is the codebase-wide replacement for `core::str::from_utf8` — every
 * runtime UTF-8 validation goes through simdutf (~3-10× faster than std's
 * scalar DFA on AVX2/NEON). NOT `const`: const evaluation (`__runtime_embed_load`) uses `core::str::from_utf8`.
 */
export function strUtf8(bytes: Bytes): string | null {
  "use inline";
  if (isUtf8(bytes)) return latin1(bytes);
  return null;
}

/** Checks if slice[offset..] has any < 0x20 or > 127 characters */
export function immutableIndexOfNewlineOrNonAscii(slice_: Bytes, offset: u32): u32 | null {
  "use inline";
  return indexOfNewlineOrNonAsciiCheckStart(slice_, offset, true);
}

export function immutableIndexOfSpaceOrNewlineOrNonAscii(slice_: Bytes, offset: u32): u32 | null {
  const slice = slice_.subarray(offset);
  if (slice.length === 0) return null;
  if (slice[0] > 127 || (slice[0] < 32 && slice[0] !== 9)) return offset;
  const i = indexOfSpaceOrNewlineOrNonAscii(slice);
  if (i === null) return null;
  // Wrapping cast instead of try_from().unwrap(), which would panic on
  // >4GB inputs.
  return ((i >>> 0) + offset) >>> 0;
}

export function indexOfNewlineOrNonAsciiCheckStart<CHECK_START extends Exact<boolean>>(
  slice_: Bytes,
  offset: u32,
  checkStart: CHECK_START,
): u32 | null {
  "use inline";
  const slice = slice_.subarray(offset);
  if (slice.length === 0) return null;
  if (checkStart) {
    // this shows up in profiling
    if (slice[0] > 127 || (slice[0] < 32 && slice[0] !== 9)) return offset;
  }
  const i = indexOfNewlineOrNonAscii(slice);
  if (i === null) return null;
  // Wrapping cast instead of try_from().unwrap(), which would panic on
  // >4GB inputs.
  return ((i >>> 0) + offset) >>> 0;
}

/**
 * Supports:
 * - `"`
 * - `'`
 * - "`"
 */
export function indexOfNeedsEscapeForJavaScriptString(slice: Bytes, quoteChar: u8): u32 | null {
  "use inline";
  if (slice.length === 0) return null;
  return indexOfNeedsEscapeForJavascriptString(slice, quoteChar);
}

function indexOfNeedsUrlEncode(slice: Bytes): u32 | null {
  if (slice.length === 0) return null;
  if (needs(slice[0])) return 0;
  // PERF: scalar loop; consider a highway entry point if hot.
  for (let i = 0; i < slice.length; i++) {
    const char = slice[i];
    // Wrapping cast.
    if (
      char > 127 ||
      char < 32 ||
      char === ch("\\") ||
      char === ch("%") ||
      char === ch('"') ||
      char === ch("#") ||
      char === ch("?") ||
      char === ch("[") ||
      char === ch("]") ||
      char === ch("^") ||
      char === ch("|") ||
      char === ch("~")
    )
      return i >>> 0;
  }
  return null;
}

function needs(c: u8): boolean {
  "use inline";
  return (
    c >= 127 ||
    c < 32 ||
    c === ch("%") ||
    c === ch("\\") ||
    c === ch('"') ||
    c === ch("#") ||
    c === ch("?") ||
    c === ch("[") ||
    c === ch("]") ||
    c === ch("^") ||
    c === ch("|") ||
    c === ch("~")
  );
}

export function immutableIndexOfChar(slice: Bytes, char: u8): u32 | null {
  "use inline";
  // Wrapping cast.
  const index = indexOfCharUsize(slice, char);
  return index !== null ? index >>> 0 : null;
}

export function indexOfCharUsize(slice: Bytes, char: u8): usize | null {
  return indexOfChar(slice, char);
}

export function indexOfCharPos(slice: Bytes, char: u8, startIndex: usize): usize | null {
  "use inline";
  if (startIndex >= slice.length) return null;
  const result = indexOfChar(slice.subarray(startIndex), char);
  if (result === null) return null;
  return result + startIndex;
}

export function immutableIndexOfNotChar(slice: Bytes, char: u8): u32 | null {
  "use inline";
  if (slice.length === 0) return null;
  if (slice[0] !== char) return 0;
  // Wrapping cast.
  const index = indexOfNotChar(slice, char);
  return index !== null ? index >>> 0 : null;
}

function decodeHexHighway(src: Bytes, dst: Bytes): usize {
  return decodeHex(src, dst);
}

export function immutableDecodeHexToBytes_1358(destination: Bytes, source: Bytes): usize {
  return immutableDecodeHexToBytes_1373(destination, source);
}

function immutableDecodeHexToBytes_1373(destination: Bytes, source: Bytes): usize {
  // Highway fast path: decode whole pairs in bulk, stopping at the first
  // invalid pair — the same semantics as the scalar loop below. Short inputs
  // stay scalar; the dynamically-dispatched FFI call isn't worth it for a
  // handful of pairs.
  const pairs = Math.min(destination.length, Math.trunc(source.length / 2));
  if (pairs >= HIGHWAY_MIN_PAIRS) {
    const written = decodeHexHighway(source.subarray(0, pairs * 2), destination.subarray(0, pairs));
    // Stopped at an invalid character.
    if (written < pairs) throw new ThrownDecodeHexError(true);
    // Destination space left over with a trailing lone hex digit
    // (mirrors the `!remain.isEmpty() && !input.isEmpty()` check below).
    if (destination.length > pairs && source.length > pairs * 2) throw new ThrownDecodeHexError(true);
    return pairs;
  }
  const destLen = destination.length;
  let remain = destination;
  let input = source;
  while (remain.length !== 0 && input.length > 1) {
    const a = HEX_DECODE_TABLE_AT_HAND[u8HexByte(input[0])];
    const b = HEX_DECODE_TABLE_AT_HAND[u8HexByte(input[1])];
    if (a === HEX_INVALID || b === HEX_INVALID) throw new ThrownDecodeHexError(true);
    remain[0] = ((a << 4) & 255) | b;
    remain = remain.subarray(1);
    input = input.subarray(2);
  }
  if (remain.length !== 0 && input.length !== 0) throw new ThrownDecodeHexError(true);
  return destLen - remain.length;
}

const HIGHWAY_MIN_PAIRS: usize = 16;

export function trimLeadingChar(slice: Bytes, char: u8): Bytes {
  const i = immutableIndexOfNotChar(slice, char);
  if (i !== null) return slice.subarray(i);
  return NOTHING;
}

/**
 * Runtime variants — prefix/suffix may borrow from a non-static
 * buffer (`hosted_git_info`, `npm-pack-args` parsers).
 */
export function trimPrefix(buffer: Bytes, prefix: Bytes): Bytes {
  "use inline";
  if (buffer.length >= prefix.length && isSame(buffer.subarray(0, prefix.length), prefix)) return buffer.subarray(prefix.length);
  return buffer;
}

export function trimSuffix(buffer: Bytes, suffix: Bytes): Bytes {
  "use inline";
  if (buffer.length >= suffix.length && isSame(buffer.subarray(buffer.length - suffix.length), suffix))
    return buffer.subarray(0, buffer.length - suffix.length);
  return buffer;
}

/**
 * Get the line number and the byte offsets of `line_range_count` above the desired line number
 * The final element is the end index of the desired line
 */
export class LineRange implements Value {
  constructor(
    readonly start: u32,
    readonly end: u32,
  ) {}
}

function indexOfLineRanges(text: Bytes, targetLine: u32): Pinned<BoundedArrayAligned<LineRange, 1>> {
  if (text.length === 0) return boundedArrayAlignedDefault(1);
  let ranges: Pinned<BoundedArrayAligned<LineRange, 1>> = boundedArrayAlignedDefault(1);
  let currentLine: u32 = 0;
  const firstNewlineOrNonasciiI = indexOfNewlineOrNonAsciiCheckStart(text, 0, true);
  if (firstNewlineOrNonasciiI === null) {
    if (targetLine === 0) {
      // Wrapping cast.
      // OOM/capacity: fire-and-forget
      let result: true | ThrownOverflowError;
      try {
        boundedArrayAlignedPush(ranges, new LineRange(0, text.length >>> 0));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownOverflowError)) throw e;
        result = e;
      }
    }
    return ranges;
  }
  const iter = NewCodePointIterator.init(text);
  let cursor: Cursor = new Cursor(firstNewlineOrNonasciiI, 0, 0);
  let firstNewlineRange: LineRange;
  block: {
    for (;;) {
      const ref = new Ref<Cursor>(cursor);
      const result = iter.next(ref);
      cursor = ref.value;
      if (!result) break;
      if (cursor.c === NL) {
        currentLine = (currentLine + 1) >>> 0;
        firstNewlineRange = new LineRange(0, cursor.i);
        break block;
      }
      if (cursor.c === CR) {
        const ref = new Ref<Cursor>(cursor);
        const result = iter.next(ref);
        cursor = ref.value;
        if (result && cursor.c === NL) {
          currentLine = (currentLine + 1) >>> 0;
          firstNewlineRange = new LineRange(0, cursor.i);
          break block;
        }
      }
    }
    // Wrapping cast.
    let result: true | ThrownOverflowError;
    try {
      boundedArrayAlignedPush(ranges, new LineRange(0, text.length >>> 0));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownOverflowError)) throw e;
      result = e;
    }
    return ranges;
  }
  // OOM/capacity: fire-and-forget
  let result: true | ThrownOverflowError;
  try {
    boundedArrayAlignedPush(ranges, firstNewlineRange);
    result = true;
  } catch (e) {
    if (!(e instanceof ThrownOverflowError)) throw e;
    result = e;
  }
  if (targetLine === 0) return ranges;
  let prevEnd: u32 = firstNewlineRange.end;
  for (;;) {
    const currentI = indexOfNewlineOrNonAsciiCheckStart(text, (cursor.i + cursor.width) >>> 0, true);
    if (currentI === null) break;
    cursor = cursor.withI(currentI);
    cursor = cursor.withWidth(0);
    const ref = new Ref<Cursor>(cursor);
    iter.next(ref);
    cursor = ref.value;
    let currentLineRange: LineRange;
    if (cursor.c === NL) {
      const start = prevEnd;
      prevEnd = cursor.i;
      currentLineRange = new LineRange(start, (cursor.i + 1) >>> 0);
    } else if (cursor.c === CR) {
      const currentEnd = cursor.i;
      const ref = new Ref<Cursor>(cursor);
      const result = iter.next(ref);
      cursor = ref.value;
      if (result && cursor.c === NL) {
        const r: LineRange = new LineRange(prevEnd, currentEnd);
        prevEnd = cursor.i;
        currentLineRange = r;
      } else {
        currentLineRange = new LineRange(prevEnd, (cursor.i + 1) >>> 0);
      }
    } else {
      continue;
    }
    if (ranges.len() === 1 && currentLine <= targetLine) {
      const newRanges = boundedArrayAlignedDefault<LineRange, 1>(1);
      // OOM/capacity: fire-and-forget
      let result: true | ThrownOverflowError;
      try {
        boundedArrayAlignedExtendFromSlice(newRanges, subarray(boundedArrayAlignedAsSlice(ranges), 1));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownOverflowError)) throw e;
        result = e;
      }
      ranges = newRanges;
    }
    // OOM/capacity: fire-and-forget
    let result: true | ThrownOverflowError;
    try {
      boundedArrayAlignedPush(ranges, currentLineRange);
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownOverflowError)) throw e;
      result = e;
    }
    if (currentLine >= targetLine) return ranges;
    currentLine = (currentLine + 1) >>> 0;
  }
  if (ranges.len() === 1 && currentLine <= targetLine) {
    const newRanges = boundedArrayAlignedDefault<LineRange, 1>(1);
    // OOM/capacity: fire-and-forget
    let result: true | ThrownOverflowError;
    try {
      boundedArrayAlignedExtendFromSlice(newRanges, subarray(boundedArrayAlignedAsSlice(ranges), 1));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownOverflowError)) throw e;
      result = e;
    }
    ranges = newRanges;
  }
  if (currentLine <= targetLine) {
    // Wrapping cast.
    // OOM/capacity: fire-and-forget
    let result: true | ThrownOverflowError;
    try {
      boundedArrayAlignedPush(ranges, new LineRange(prevEnd, text.length >>> 0));
      result = true;
    } catch (e) {
      if (!(e instanceof ThrownOverflowError)) throw e;
      result = e;
    }
  }
  return ranges;
}

const NL: i32 = 10;
const CR: i32 = 13;

/** Get N lines from the start of the text */
export function getLinesInText(text: Bytes, line: u32): Pinned<BoundedArrayAligned<Bytes, 1>> | null {
  const ranges = indexOfLineRanges(text, line);
  if (ranges.len() === 0) return null;
  const results = boundedArrayAlignedDefault<Bytes, 1>(1);
  for (const range of boundedArrayAlignedAsSlice(ranges)) {
    // OOM/capacity: fire-and-forget
    failureOf(() => boundedArrayAlignedPush(results, text.subarray(range.start, range.end)), ThrownOverflowError);
  }
  const mutSlice = boundedArrayAlignedAsMutSlice(results);
  reversePart(mutSlice, 0, mutSlice.length);
  return results;
}

export function firstNonAscii16(slice: Lasting<u16[]>): u32 | null {
  "use inline";
  // PERF: scalar loop; consider a highway kernel or a simdutf utf16 validator if hot.
  for (let i = 0; i < slice.length; i++) {
    const char = slice[i];
    // Wrapping cast.
    if (char > 127) return i >>> 0;
  }
  return null;
}

export function isAllWhitespace(slice: Bytes): boolean {
  let begin2: usize = 0;
  while (begin2 < slice.length) {
    const item = slice[begin2];
    if (!(
      item === WHITESPACE_CHARS[0] ||
      item === WHITESPACE_CHARS[1] ||
      item === WHITESPACE_CHARS[2] ||
      item === WHITESPACE_CHARS[3] ||
      item === WHITESPACE_CHARS[4] ||
      item === WHITESPACE_CHARS[5]
    ))
      break;
    begin2++;
  }
  return begin2 === slice.length;
}

export const WHITESPACE_CHARS: Bytes = WHITESPACE_CHARS_TABLE;

export function lengthOfLeadingWhitespaceAscii(slice: Bytes): usize {
  "use inline";
  outer: for (let i = 0; i < slice.length; i++) {
    const c = slice[i];
    for (const wc of WHITESPACE_CHARS) if (c === wc) continue outer;
    return i;
  }
  return slice.length;
}

/**
 * Lexicographic byte-slice ordering (memcmp fast path).
 * Semantically identical to `<[u8] as Ord>::cmp`.
 *
 * Delegates to `<[u8] as Ord>::cmp` rather than an extern `libc::memcmp` call:
 * the std specialisation lowers to the `memcmp` LLVM builtin, so LLVM can
 * inline the short-string fast path and skip the PLT trampoline.
 * `#[inline(always)]` because this
 * sits inside `sort_unstable_by` comparators on the install hot path.
 */
export function order(a: Bytes, b: Bytes): int {
  return orderOfBytes(a, b);
}

/**
 * Generic lexicographic slice ordering.
 * For `T = u8` prefer `order` (memcmp fast path).
 */
export function orderT(a: Lasting<u16[]>, b: Lasting<u16[]>): int {
  "use inline";
  return orderOfAll<u16>(a, b, (x, y) => orderOf(x, y));
}

/**
 * `a < b`, `a === b` or `a > b` of JavaScript, for UTF-8 and WTF-8: the order of the UTF-16 code
 * units, which is not `order` where a character outside the BMP meets one from U+D800. Other
 * bytes are what `TextDecoder` makes of them, so it is a total order of all texts.
 */
export function orderUtf16(a: Bytes, b: Bytes): int {
  const count = Math.min(a.length, b.length);
  let count2 = 0;
  for (let i = 0; i < count; i++) {
    const item = a[i];
    const y = b[i];
    if (item !== y) break;
    count2++;
  }
  const x = count2 < a.length ? a[count2] : null;
  const y = count2 < b.length ? b[count2] : null;
  const isAscii2 = (byte: u8 | null): boolean => byte === null || isAsciiCode(byte);
  if (isAscii2(x) && isAscii2(y) && isAscii2(count2 > 0 ? a[count2 - 1] : null)) return orderOfOptions(x, y, (x, y) => orderOf(x, y));
  // From the start of the sequence that the first difference may be part of: a lead byte starts one in every text.
  const before = a.subarray(Math.max(count2 - 3, 0), count2);
  const at = lastPositionFrom(0, before.length, i => {
    const item = before[i];
    return !(item >= 128 && item < 192);
  });
  const start = at !== null && before[at] >= 192 ? count2 - (before.length - at) : count2;
  const iterator = wtf8DecodedUnits(a.subarray(start));
  const all = pinned(new Vec<u16>());
  for (let next: u16 | null = iterator.next(); next !== null; next = iterator.next()) all.push(next);
  const iterator2 = wtf8DecodedUnits(b.subarray(start));
  const vec = pinned(new Vec<u16>());
  for (let next: u16 | null = iterator2.next(); next !== null; next = iterator2.next()) vec.push(next);
  return orderOfAll<u16>(all.all(), vec.all(), (x, y) => orderOf(x, y));
}

export function sortAsc(in_: Lasting<Bytes[]>): void {
  "use inline";
  // Perf: a SIMD comparator might be faster here; never measured.
  sortPart(in_, 0, in_.length, (x, y) => order(x, y));
}

export function sortDesc(in_: Lasting<Bytes[]>): void {
  "use inline";
  // Perf: a SIMD comparator might be faster here; never measured.
  sortPart(in_, 0, in_.length, (x, y) => order(y, x));
}

export function toAsciiHexValue(character: u8): u8 {
  "use inline";
  // Precondition-based (no Option).
  return hexDigitValue(character)!;
}

export const UNICODE_REPLACEMENT: u32 = 65533;

/**
 * Returns true if the input has the prefix and the next character is not an identifier character
 * Also returns true if the input ends with the prefix (i.e. EOF)
 *
 * Example:
 * ```text
 * has_prefix_with_word_boundary("console.log", "console") // true
 * has_prefix_with_word_boundary("console.log", "log") // false
 * has_prefix_with_word_boundary("console.log", "console.log") // true
 * ```
 */
export function hasPrefixWithWordBoundary(input: Bytes, prefix: Bytes): boolean {
  if (hasPrefixComptime(input, prefix)) {
    if (input.length === prefix.length) return true;
    const next = input.subarray(prefix.length);
    const bytes = fourBytes(next[0], next.length > 1 ? next[1] : 0, next.length > 2 ? next[2] : 0, next.length > 3 ? next[3] : 0);
    const cp = decodeWtf8RuneT<i32, typeof OfI32>(bytes, wtf8ByteSequenceLength(next[0]), -1, OfI32);
    if (cp < 0 || !isIdentifierContinue(cp >>> 0)) return true;
  }
  return false;
}

function concatWithLength(args: Lasting<Bytes[]>, length: usize): Bytes {
  "use inline";
  const buffer = pinned(Buf.filled(length, 0));
  const out = buffer.bytes();
  let off: usize = 0;
  for (const arg of args) {
    out.set(arg, off);
    off += arg.length;
  }
  // all bytes should be used
  return out;
}

export function immutableConcat(args: Lasting<Bytes[]>): Bytes {
  let length: usize = 0;
  for (const arg of args) length += arg.length;
  return concatWithLength(args, length);
}

export function mustEscapeYamlString(contents: Bytes): boolean {
  if (contents.length === 0) return true;
  switch (contents[0]) {
    case ch("A"):
    case ch("B"):
    case ch("C"):
    case ch("D"):
    case ch("E"):
    case ch("F"):
    case ch("G"):
    case ch("H"):
    case ch("I"):
    case ch("J"):
    case ch("K"):
    case ch("L"):
    case ch("M"):
    case ch("N"):
    case ch("O"):
    case ch("P"):
    case ch("Q"):
    case ch("R"):
    case ch("S"):
    case ch("T"):
    case ch("U"):
    case ch("V"):
    case ch("W"):
    case ch("X"):
    case ch("Y"):
    case ch("Z"):
    case ch("a"):
    case ch("b"):
    case ch("c"):
    case ch("d"):
    case ch("e"):
    case ch("f"):
    case ch("g"):
    case ch("h"):
    case ch("i"):
    case ch("j"):
    case ch("k"):
    case ch("l"):
    case ch("m"):
    case ch("n"):
    case ch("o"):
    case ch("p"):
    case ch("q"):
    case ch("r"):
    case ch("s"):
    case ch("t"):
    case ch("u"):
    case ch("v"):
    case ch("w"):
    case ch("x"):
    case ch("y"):
    case ch("z"):
      return (
        hasPrefixComptime(contents, letters("Yes")) ||
        hasPrefixComptime(contents, letters("No")) ||
        hasPrefixComptime(contents, letters("true")) ||
        hasPrefixComptime(contents, letters("false")) ||
        anyFrom(1, contents.length, i => {
          return hasByte(': \t\r\n\u000b\f\\",[]', contents[i]);
        })
      );
    default:
      return true;
  }
}

export class QuoteEscapeFormatFlags implements Value {
  constructor(
    readonly quoteChar: u8,
    readonly json: boolean,
    readonly strEncoding: Encoding,
  ) {}
}

/** usage: print(" string: '{}' ", format_escapes_js("hello'world!")); */
export function formatEscapes(str: Bytes, flags: QuoteEscapeFormatFlags): QuoteEscapeFormat {
  return new QuoteEscapeFormat(str, flags);
}

export class QuoteEscapeFormat implements Value {
  constructor(
    readonly data: Bytes,
    readonly flags: QuoteEscapeFormatFlags,
  ) {}

  fmt(f: Formatter): true | null {
    // PERF: buffer through
    // a Vec so `writePreQuotedString`'s `PrinterWriter` bound is met
    // without an adapter for `core::fmt::Formatter`. Profile if hot.
    const buf = pinned(new Buf(this.data.length + 8));
    // ascii_only
    if (
      failsWith(
        () => writePreQuotedString(this.data, buf, this.flags.quoteChar, false, this.flags.json, this.flags.strEncoding, vecWriteAll),
        ThrownErrorError,
      )
    )
      return null;
    f.add(latin1(buf.bytes()));
    return true;
  }
}

/** Width-generic `indexOfCharUsize`. */
export function indexOfScalar(input: Bytes, scalar: u8): usize | null {
  return u8IndexOfUnit(input, scalar);
}

export function withoutSuffixComptime(input: Bytes, suffix: Bytes): Bytes {
  "use inline";
  if (hasSuffixComptime(input, suffix)) return input.subarray(0, input.length - suffix.length);
  return input;
}

export function withoutPrefixIfPossibleComptime(input: Bytes, prefix: Bytes): Bytes | null {
  "use inline";
  if (hasPrefixComptime(input, prefix)) return input.subarray(prefix.length);
  return null;
}

/** Returns the first byte of the string which matches the expected byte and the rest of the string excluding the first byte */
export function splitFirstWithExpected(self_: Bytes, expected: u8): Bytes | null {
  "use inline";
  if (self_.length !== 0 && self_[0] === expected) return self_.subarray(1);
  return null;
}

export const enum PercentEncodeError {
  OutOfMemory,
  IncompleteUTF8,
}

export function percentEncodeWrite(utf8Input: Bytes, writer: Pinned<Buf>): void {
  let remaining = utf8Input;
  for (;;) {
    const j = indexOfNeedsUrlEncode(remaining);
    if (j === null) break;
    const safe = remaining.subarray(0, j);
    remaining = remaining.subarray(j);
    const codePointLen = wtf8ByteSequenceLengthWithInvalid(remaining[0]);
    if (remaining.length < codePointLen) throw new ThrownPercentEncodeError(PercentEncodeError.IncompleteUTF8);
    const toEncode = remaining.subarray(0, codePointLen);
    remaining = remaining.subarray(codePointLen);
    writer.reserve(safe.length + 3 * codePointLen);
    // Write the safe bytes
    writer.add(safe);
    // URL encode the code point
    for (const byte of toEncode) {
      const h = hex2Lower(byte);
      writer.pushAll(ch("%"), h[0], h[1]);
    }
  }
  // Write the rest of the string
  writer.add(remaining);
}

/** JavaScript's `encodeURIComponent` on bytes: every byte but `A-Z a-z 0-9 - _ . ! ~ * ' ( )` becomes `%XX`. */
export function percentEncodeUriComponent(input: Bytes, writer: Pinned<Buf>): void {
  for (const byte of input) {
    let asciiAlphanumeric = isAsciiAlphanumeric(byte);
    if (!asciiAlphanumeric) {
      switch (byte) {
        case 45:
        case 95:
        case 46:
        case 33:
        case 126:
        case 42:
        case 39:
        case 40:
        case 41:
          asciiAlphanumeric = true;
          break;
        default:
          asciiAlphanumeric = false;
      }
    }
    if (asciiAlphanumeric) {
      writer.push(byte);
    } else {
      const h = hex2Upper(byte);
      writer.pushAll(ch("%"), h[0], h[1]);
    }
  }
}

/** Levenshtein's distance: how many elements have to be replaced, added or removed to make `b` of `a`. */
export function editDistance<T_ extends number, U extends SliceOf<T_>>(a: U, b: U, ne: (self: T_, other: T_) => boolean): usize {
  const end = b.length + 1;
  const row = pinned(new Vec<usize>());
  row.reserve(end);
  for (let item = 0; item < end; item++) row.push(item);
  for (let i = 0; i < a.length; i++) {
    const item = a[i];
    let diagonal: usize = row.room[0];
    row.room[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const item2 = b[j];
      const substituted = diagonal + bitOf(ne(item, item2));
      diagonal = row.room[j + 1];
      row.room[j + 1] = Math.min(Math.min(substituted, row.room[j] + 1), diagonal + 1);
    }
  }
  return row.room[b.length];
}

/** Levenshtein's distance: how many elements have to be replaced, added or removed to make `b` of `a`. */
export function editDistance_U8CopiedIterU8(a: Bytes, b: Bytes): usize {
  const end = b.length + 1;
  const row = pinned(new Vec<usize>());
  row.reserve(end);
  for (let item = 0; item < end; item++) row.push(item);
  for (let i = 0; i < a.length; i++) {
    const item = a[i];
    let diagonal: usize = row.room[0];
    row.room[0] = i + 1;
    for (let j = 0; j < b.length; j++) {
      const item2 = b[j];
      const substituted = diagonal + bitOf(u8NePartialEq(item, item2));
      diagonal = row.room[j + 1];
      row.room[j + 1] = Math.min(Math.min(substituted, row.room[j] + 1), diagonal + 1);
    }
  }
  return row.room[b.length];
}

/**
 * ASCII hex-digit test for code-point–width inputs (`i32` `CodePoint`,
 * `u16`, `u32`). Out-of-`u8`-range or negative values return `false`.
 * For plain `u8`, call `u8::is_ascii_hexdigit` directly instead.
 */
export function isHexCodePoint(cp: u32): boolean {
  "use inline";
  return cp <= 255 && isAsciiHexDigit(cp);
}

/**
 * Unicode `Zs` (Space_Separator) general category — the exact 17-codepoint
 * set, stable since Unicode 4.0. Shared core of:
 *   - ECMAScript `WhiteSpace` (js_parser::lexer)
 *   - CommonMark §2.1 "Unicode whitespace" (md::helpers)
 * Callers compose with their own ASCII / U+FEFF / line-terminator extras —
 * those differ per spec and MUST NOT be folded in here (FEFF is Cf, not Zs;
 * 2028/2029 are Zl/Zp).
 */
export function isUnicodeSpaceSeparator(cp: u32): boolean {
  "use inline";
  switch (cp) {
    case 32:
    case 160:
    case 5760:
    case 0x2000:
    case 0x2001:
    case 0x2002:
    case 8195:
    case 0x2004:
    case 8197:
    case 8198:
    case 8199:
    case 0x2008:
    case 8201:
    case 8202:
    case 8239:
    case 8287:
    case 0x3000:
      return true;
    default:
      return false;
  }
}

export function toUtf8AllocWithType(utf16: Lasting<u16[]>): Buf {
  return toUtf8Alloc(utf16);
}

/** Compare a UTF-16 string against a UTF-8 string without allocating. */
export function utf16EqlString(text: Lasting<u16[]>, str: Bytes): boolean {
  // UTF-16 encoding can never be longer than the UTF-8 encoding.
  if (text.length > str.length) return false;
  const temp = zeros(4);
  const n = text.length;
  let j: usize = 0;
  let i: usize = 0;
  while (i < n) {
    // `decodeWtf16Raw` avoids the `|`-precedence bug of the old
    // open-coded math, which mis-decoded supplementary code points >= U+20000.
    const [cp, adv]: [u32, u8] = decodeWtf16Raw(subarray(text, i));
    i += adv;
    const width = encodeWtf8Rune(temp, cp);
    if (j + width > str.length) return false;
    if (!isSame(temp.subarray(0, width), str.subarray(j, j + width))) return false;
    j += width;
  }
  return j === str.length;
}

/**
 * `strings.toUTF16AllocForReal` — like `toUtf16Alloc` but **always**
 * returns a `Vec<u16>` (pure-ASCII inputs are widened 1:1 instead of
 * returning `null`).
 */
export function toUtf16AllocForReal(bytes: Bytes, failIfInvalid: boolean, sentinel: boolean): Vec<u16> {
  const v = toUtf16Alloc(bytes, failIfInvalid, sentinel);
  if (v !== null) return v.moved();
  // All-ASCII path: widen each byte.
  const out = pinned(new Vec<u16>());
  out.reserve(bytes.length + bitOf(sentinel));
  for (const byte of bytes) out.push(byte);
  if (sentinel) out.push(0);
  return out.moved();
}

/**
 * Strip `prefix` from `input` if present.
 * Unlike `without_prefix_comptime`, this accepts a non-`'static` prefix.
 */
export function withoutPrefix(input: Bytes, prefix: Bytes): Bytes {
  "use inline";
  if (hasPrefix(input, prefix)) return input.subarray(prefix.length);
  return input;
}

/**
 * `strings.convertUTF8toUTF16InBuffer` — UTF-8 → UTF-16LE into a caller-supplied
 * buffer (capacity ≥ `input.len()` u16). SIMD fast path via simdutf; on invalid
 * UTF-8 falls back to a scalar WTF-8 decoder that emits U+FFFD for malformed
 * bytes and passes unpaired surrogates through (so non-empty input never yields
 * an empty slice — fixes #8197).
 *
 * Panics when the output does not fit. Callers that cannot statically size
 * `buf` for the worst case must use `tryConvertUtf8ToUtf16InBuffer`.
 */
export function convertUtf8ToUtf16InBuffer(buf: Lasting<u16[]>, input: Bytes): Lasting<u16[]> {
  const out = tryConvertUtf8ToUtf16InBuffer(buf, input);
  if (out !== null) return out;
  unreachable();
}

/**
 * Checked variant of [`convertUtf8ToUtf16InBuffer`]: returns `null` when
 * the converted output does not fit in `buf`.
 */
function tryConvertUtf8ToUtf16InBuffer(buf: Lasting<u16[]>, input: Bytes): Lasting<u16[]> | null {
  "use inline";
  const buf2 = pinned(new BorrowedBuf<u16, Lasting<u16[]>>(buf, 0));
  return tryWriteWtf8AsUtf16(input, buf2) ? subarray(buf2.buf, 0, buf2.filled) : null;
}

/** Returns false if `out` is too short (invalid byte → U+FFFD; lone surrogates pass through). */
function tryWriteWtf8AsUtf16(input: Bytes, out: Pinned<BorrowedBuf<u16, Lasting<u16[]>>>): boolean {
  if (input.length === 0) return true;
  const bounded = WithUtf16Len.utf8WorstCase(input, out.buf.length - out.filled) ?? WithUtf16Len.utf8(input);
  if (bounded.utf16Len > out.buf.length - out.filled) return false;
  if (withErrorsLe_196(bounded, out).isSuccessful()) return true;
  // A stray continuation byte adds nothing to `utf16Len` but becomes one U+FFFD.
  let rest = input;
  for (;;) {
    if (rest.length < 1) break;
    const byte = rest[0];
    const after = rest.subarray(1);
    if (isAsciiCode(byte) && out.buf.length - out.filled >= 1) {
      out.append<u16>([byte]);
      rest = after;
      continue;
    }
    const [cp, adv]: [u32, usize] = decodeWtf8One(rest);
    if (cp <= 0xffff && out.buf.length - out.filled >= 1) {
      out.append<u16>([cp]);
    } else if (cp > 0xffff && out.buf.length - out.filled >= 2) {
      const parts = encodeSurrogatePair(cp);
      out.append<u16>([parts[0], parts[1]]);
    } else {
      return false;
    }
    rest = rest.subarray(adv);
  }
  return true;
}

/** Returns false if `out` is too short (lone surrogates pass through, three bytes each). */
export function tryWriteUtf16AsWtf8(input: Lasting<u16[]>, out: Pinned<BorrowedBuf<u8, Bytes>>): boolean {
  if (input.length === 0) return true;
  const bounded = WithUtf8Len.utf16WorstCase(input, out.buf.length - out.filled) ?? WithUtf8Len.utf16WithReplacement(input);
  if (bounded.utf8Len > out.buf.length - out.filled) return false;
  if (withErrorsLe_230(bounded, out).isSuccessful()) return true;
  let rest = input;
  const bytes = zeros(4);
  while (rest.length !== 0) {
    const [cp, adv]: [u32, u8] = decodeWtf16Raw(rest);
    const len = encodeWtf8Rune(bytes, cp);
    out.appendU8(bytes.subarray(0, len));
    rest = subarray(rest, adv);
  }
  return true;
}

/**
 * Decode one WTF-8 sequence at the head of `s`; invalid lead/truncated → (U+FFFD, 1).
 * Lone surrogates pass through (WTF-8). Helper for `convertUtf8ToUtf16InBuffer`.
 */
function decodeWtf8One(s: Bytes): [u32, usize] {
  const b = s[0];
  if (b < 128) return [b, 1];
  const width = wtf8ByteSequenceLengthWithInvalid(b);
  if (width === 1) return [65533, 1];
  const take = Math.min(width, s.length);
  const buf = zeros(4);
  buf.set(s.subarray(0, take));
  const cp = decodeWtf8RuneT<i32, typeof OfI32>(buf, width, -1, OfI32);
  if (cp < 0) return [65533, 1];
  return [cp >>> 0, take];
}

/**
 * `strings.toUTF16Alloc` — convert UTF-8 → UTF-16LE **iff** `bytes` contains
 * any non-ASCII byte; pure-ASCII inputs return `Ok(None)` (caller keeps the
 * 8-bit form). When `failIfInvalid` is set, invalid UTF-8 yields
 * `Err(InvalidByteSequence)`; otherwise invalid sequences are replaced with
 * U+FFFD. When `sentinel` is set the result
 * includes a trailing 0 u16.
 */
function toUtf16Alloc(bytes: Bytes, failIfInvalid: boolean, sentinel: boolean): Pinned<Vec<u16>> | null {
  return firstNonAsciiUsize(bytes) !== null ? nonAsciiToUtf16Alloc(bytes, failIfInvalid, sentinel) : null;
}

/** `toUtf16Alloc` for text that becomes a JS string: half the size where no code point is above U+00FF. */
export function decodeUtf8Alloc(bytes: Bytes, failIfInvalid: boolean): DecodedUtf8 {
  const first = firstNonAsciiUsize(bytes);
  if (first === null) return { kind: DecodedUtf8Kind.Ascii };
  const latin12 = unicodeDraftUtf8ToLatin1(bytes, first);
  if (latin12 !== null) return { kind: DecodedUtf8Kind.Latin1, value: latin12 };
  return { kind: DecodedUtf8Kind.Utf16, value: nonAsciiToUtf16Alloc(bytes, failIfInvalid, false) };
}

/** WTF-8 → UTF-16LE iff `bytes` contains any non-ASCII byte; pure-ASCII inputs return `null`. */
export function wtf8ToUtf16Alloc(bytes: Bytes): Pinned<Vec<u16>> | null {
  const nonAsciiUsize = firstNonAsciiUsize(bytes);
  if (nonAsciiUsize === null) return null;
  const ascii = bytes.subarray(0, nonAsciiUsize);
  const rest = bytes.subarray(nonAsciiUsize);
  const out = pinned(roomy<u16>(bytes.length));
  for (const item of ascii) out.push(item);
  const fits = appendWith(out, USIZE_MAX, out => tryWriteWtf8AsUtf16(rest, out));
  return out;
}

/**
 * `PATTERN_KEY_COMPARE` from the Node.js ESM resolution spec — the comparator
 * behind `NewGlobLengthSorter`. Returns an `Ordering` suitable for
 * `slice.sort_by(|a, b| glob_length_compare(a, b))` to sort in **descending
 * order of specificity**.
 */
export function globLengthCompare(keyA: Bytes, keyB: Bytes): int {
  const starA = immutableIndexOfChar(keyA, ch("*"));
  const starB = immutableIndexOfChar(keyB, ch("*"));
  const baseLengthA = starA ?? keyA.length;
  const baseLengthB = starB ?? keyB.length;
  if (baseLengthA > baseLengthB) return -1;
  if (baseLengthB > baseLengthA) return 1;
  if (starA === null) return 1;
  if (starB === null) return -1;
  if (keyA.length > keyB.length) return -1;
  if (keyB.length > keyA.length) return 1;
  return 0;
}

export class ThrownPercentEncodeError {
  constructor(readonly error: PercentEncodeError) {}
}
