"use on demand";
import { Buf, fourBytes, listed, zeros } from "../../../../rust/buf.ts";
import { type Bytes, kept, startsWith } from "../../../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../../../rust/core.ts";
import { Formatter } from "../../../../rust/formatting.ts";
import { allFrom } from "../../../../rust/lists.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { load16, load64, subarray } from "dough";
import { USE_SIMDUTF } from "../../feature-flags.ts";
import {
  allocateLatin1IntoUtf8WithList,
  appendWith2,
  drainFront,
  encodeWtf8Rune,
  toUtf8AllocFromLeBytes,
  u16GetSupplementary,
  u16IsLead,
  u16IsTrail,
} from "../../index.ts";
import { UNICODE_REPLACEMENT, firstNonAscii } from "../immutable.ts";
import { DECODED_TABLE_2 } from "../../../common/tables.ts";
import "../../../model/core/io/borrowed-buf.ts";
import "../../../model/highway.ts";
import { type SIMDUTFResult, WithUtf16Len, fromUtf8, latin1WithErrors } from "../../../simdutf-sys/simdutf.ts";

const BYTES_239_187_191: Bytes = listed([239, 187, 191]);

/**
 * Convert potentially ill-formed UTF-8 or UTF-16 bytes to a Unicode Codepoint.
 * - Invalid codepoints are replaced with `zero` parameter
 * - Null bytes return 0
 */
export function decodeWtf8RuneT<
  T_ extends number,
  OfT extends {
    from2_2(self: u8): T_;
    bitor(self: T_, other: T_): T_;
    shl(self: T_, other: u32): T_;
    lt(self: T_, other: T_): boolean;
    gt(self: T_, other: T_): boolean;
  },
>(p: Bytes, len: u8, zero: T_, ofT: OfT): T_ {
  "use inline";
  if (len === 0) return zero;
  if (len === 1) return ofT.from2_2(p[0]);
  return decodeWtf8RuneTMultibyte<OfT, T_>(p, len, zero, ofT);
}

/**
 * Thin wrapper over the canonical T0 `allocateLatin1IntoUtf8WithList`.
 * Kept `Result`-typed for source-compat with existing callers (TextEncoder /
 * encoding.rs / ConsoleObject) — the bun_core impl is infallible per
 * PORTING.md §Allocators (panic-on-OOM), so this is always `Ok`.
 */
export function allocateLatin1IntoUtf8(latin1_: Bytes): Buf {
  return allocateLatin1IntoUtf8WithList(new Buf(latin1_.length), 0, latin1_);
}

/**
 * `strings.UTF16Replacement` — decoded UTF-16 codepoint
 * with surrogate metadata.
 */
class UTF16Replacement implements Value {
  constructor(
    readonly codePoint: u32,
    readonly len: u8,
  ) {}

  utf8Width(): u8 {
    "use inline";
    if (this.codePoint <= 127) return 1;
    if (this.codePoint >= 128 && this.codePoint <= 0x7ff) return 2;
    if (this.codePoint >= 0x800 && this.codePoint <= 0xffff) return 3;
    return 4;
  }
}

function convertUtf8BytesIntoUtf16WithLength(sequence: Bytes, len: u8, remainingLen: usize): UTF16Replacement {
  switch (len) {
    case 2:
      if (sequence[1] < 128 || sequence[1] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
      return new UTF16Replacement(((sequence[0] << 6) + sequence[1] - 12416) >>> 0, len);
    case 3: {
      const x = sequence[0];
      if (x === 224) {
        if (sequence[1] < 160 || sequence[1] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
      } else if (x === 237) {
        if (sequence[1] < 128 || sequence[1] > 159) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
      } else if (sequence[1] < 128 || sequence[1] > 191) {
        return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
      }
      if (sequence[2] < 128 || sequence[2] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 2);
      return new UTF16Replacement(((sequence[0] << 12) + (sequence[1] << 6) + sequence[2] - 0xe2080) >>> 0, len);
    }
    case 4: {
      const x = sequence[0];
      if (x === 240) {
        if (sequence[1] < 144 || sequence[1] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
      } else if (x === 244) {
        if (sequence[1] < 128 || sequence[1] > 143) {
          // invalid code point
          // this used to be an assertion
          return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
        }
      } else {
        if (x <= 239 || x >= 245) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
        if (sequence[1] < 128 || sequence[1] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
      }
      if (sequence[2] < 128 || sequence[2] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 2);
      if (sequence[3] < 128 || sequence[3] > 191) return new UTF16Replacement(UNICODE_REPLACEMENT, 3);
      return new UTF16Replacement(((sequence[0] << 18) + (sequence[1] << 12) + (sequence[2] << 6) + sequence[3] - 0x3c82080) >>> 0, len);
    }
    default:
      // invalid unicode sequence
      // 1 or 0 are both invalid here
      return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
  }
}

function convertUtf8BytesIntoUtf16(bytes: Bytes): UTF16Replacement {
  const x = bytes.length;
  let sequence: Bytes;
  switch (x) {
    case 0:
      unreachable();
    case 1:
      sequence = fourBytes(bytes[0], 0, 0, 0);
      break;
    case 2:
      sequence = fourBytes(bytes[0], bytes[1], 0, 0);
      break;
    case 3:
      sequence = fourBytes(bytes[0], bytes[1], bytes[2], 0);
      break;
    default:
      sequence = kept(bytes.subarray(0, 4));
  }
  const sequenceLength = nonAsciiSequenceLength(sequence[0]);
  return convertUtf8BytesIntoUtf16WithLength(sequence, sequenceLength, bytes.length);
}

/** Codepoint at the front of non-empty `bytes`; ill-formed input is U+FFFD per maximal subpart. */
export function utf8CodepointWithFffd(bytes: Bytes): UTF16Replacement {
  "use inline";
  const lead = bytes[0];
  if (lead < 128) return new UTF16Replacement(lead, 1);
  const r = convertUtf8BytesIntoUtf16(bytes);
  return new UTF16Replacement(r.codePoint, Math.max(r.len, 1));
}

export function copyU8IntoU16(output_: Lasting<u16[]>, input_: Bytes): void {
  "use inline";
  const n = Math.min(input_.length, output_.length);
  for (let i = 0; i < n; i++) output_[i] = input_[i];
}

/**
 * It is common on Windows to find files that are not encoded in UTF8. Most of these include
 * a 'byte-order mark' codepoint at the start of the file. The layout of this codepoint can
 * determine the encoding.
 *
 * https://en.wikipedia.org/wiki/Byte_order_mark
 */
export const enum BOM {
  Utf8,
  Utf16Le,
}

export const BOM_UTF8_BYTES: Bytes = BYTES_239_187_191;

const BOM_UTF16_LE_BYTES: Bytes = DECODED_TABLE_2;

export function bomDetect(bytes: Bytes): BOM | null {
  "use inline";
  if (bytes.length < 3) return null;
  if (startsWith(bytes, BOM_UTF8_BYTES)) return BOM.Utf8;
  if (startsWith(bytes, BOM_UTF16_LE_BYTES)) return BOM.Utf16Le;
  return null;
}

/**
 * If an allocation is needed, free the input and the caller will
 * replace it with the new return
 */
export function bomRemoveAndConvertToUtf8AndFree(self: BOM, bytes: Pinned<Buf>): Buf {
  if (self === BOM.Utf8) {
    drainFront(bytes, 3);
    return bytes.moved();
  }
  // `trimmedBytes` is `&[u8]` at offset 2 of a `Vec<u8>`; alignment is
  // not guaranteed ≥ 2, so casting to `&[u16]` is UB. Route through
  // the byte-level helper which copies into an aligned `Vec<u16>` first.
  const trimmedBytes = bytes.room.subarray(2, bytes.length);
  const out = pinned(toUtf8AllocFromLeBytes(trimmedBytes));
  return out.moved();
}

function nonAsciiSequenceLength(firstByte: u8): u8 {
  if (firstByte <= 193) return 0;
  if (firstByte >= 194 && firstByte <= 223) return 2;
  switch (firstByte) {
    case 224:
    case 225:
    case 226:
    case 227:
    case 228:
    case 229:
    case 230:
    case 231:
    case 232:
    case 233:
    case 234:
    case 235:
    case 236:
    case 237:
    case 238:
    case 239:
      return 3;
    case 240:
    case 241:
    case 242:
    case 243:
    case 244:
      return 4;
    default:
      return 0;
  }
}

export function toUTF16ErrorFmt(self: ToUTF16Error, f: Formatter): true | null {
  "use inline";
  f.add(self === ToUTF16Error.OutOfMemory ? "OutOfMemory" : "InvalidByteSequence");
  return true;
}

export const enum ToUTF16Error {
  OutOfMemory,
  InvalidByteSequence,
}

/** UTF-8 text in the narrowest form a JS string can hold it in. */
export const enum DecodedUtf8Kind {
  /** The input is its own Latin-1 form. */
  Ascii,
  Latin1,
  Utf16,
}
export type DecodedUtf8 =
  | { readonly kind: DecodedUtf8Kind.Ascii }
  | { readonly kind: DecodedUtf8Kind.Latin1; readonly value: Pinned<Buf> }
  | { readonly kind: DecodedUtf8Kind.Utf16; readonly value: Pinned<Vec<u16>> };

/** `null` unless `bytes` is valid UTF-8 without a code point above U+00FF, and there is memory for the result. */
export function unicodeDraftUtf8ToLatin1(bytes: Bytes, firstNonAsciiIdx: usize): Pinned<Buf> | null {
  "use inline";
  // `null` if the caller has cut the lead byte off.
  if (
    firstNonAsciiIdx >= bytes.length ||
    (firstNonAsciiIdx < bytes.length && (bytes[firstNonAsciiIdx] === 194 || bytes[firstNonAsciiIdx] === 195))
  )
    return nonAsciiUtf8ToLatin1(bytes, firstNonAsciiIdx);
  return null;
}

function nonAsciiUtf8ToLatin1(bytes: Bytes, firstNonAsciiIdx: usize): Pinned<Buf> | null {
  "use noinline";
  const fits = (chunk: Bytes): boolean => {
    let sum: u8 = 0;
    for (const item of chunk) sum = Math.max(sum, item);
    return sum < FIRST_LEAD_BYTE_ABOVE_LATIN1;
  };
  const ascii = bytes.subarray(0, firstNonAsciiIdx);
  const rest = bytes.subarray(firstNonAsciiIdx);
  const count = Math.trunc((rest.length + 0x100 - 1) / 0x100);
  if (!allFrom(0, count, i => fits(rest.subarray(i * 0x100, Math.min(i * 0x100 + 0x100, rest.length))))) return null;
  const out = pinned(new Buf());
  if (rest.length <= MAX_SHORT) {
    const decoded = zeros(64);
    let len: usize = 0;
    let from: usize = 0;
    while (from < rest.length) {
      if (rest.length - from >= 8) {
        const word = rest.subarray(from, from + 8);
        if ((load64(word, 0) & 0x8080808080808080n) === 0n) {
          decoded.set(word, len);
          from += 8;
          len += 8;
          continue;
        }
      }
      const byte = rest[from];
      from++;
      let x: u8;
      if (byte < 128) {
        x = byte;
      } else {
        const next = from < rest.length ? rest[from] : 0;
        if (byte < 194 || (next & 192) !== 128) return null;
        from++;
        x = ((byte << 6) & 255) | (next & 63);
      }
      decoded[len] = x;
      len++;
    }
    out.reserveExactly(ascii.length + len);
    out.add(ascii);
    out.add(decoded.subarray(0, len));
    return out;
  }
  const input = WithUtf16Len.utf8(rest);
  out.reserveExactly(ascii.length + input.utf16Len);
  out.add(ascii);
  return appendWith2<SIMDUTFResult>(out, USIZE_MAX, out => latin1WithErrors(input, out)).isSuccessful() ? out : null;
}

const FIRST_LEAD_BYTE_ABOVE_LATIN1: u8 = 196;

/** Up to here a loop is faster than the calls of simdutf. */
const MAX_SHORT: usize = 64;

function utf16Codepoint(input: Lasting<u16[]>): UTF16Replacement {
  "use inline";
  const c = input[0];
  if (u16IsLead(c)) {
    // surrogate pair
    if (input.length === 1) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
    // Falls through with len=2 even when input[1] is not a trail
    // surrogate; callers depend on that iteration behaviour.
    // return error.UnexpectedSecondSurrogateHalf;
    return new UTF16Replacement(u16GetSupplementary(c, input[1]), 2);
  }
  if (u16IsTrail(c)) return new UTF16Replacement(UNICODE_REPLACEMENT, 1);
  return new UTF16Replacement(c, 1);
}

export function elementLengthUtf8IntoUtf16(utf82: Bytes): usize {
  let utf8Remaining = utf82;
  let count: usize = 0;
  if (USE_SIMDUTF) return fromUtf8(utf82);
  for (;;) {
    const i = firstNonAscii(utf8Remaining);
    if (i === null) break;
    count += i;
    utf8Remaining = utf8Remaining.subarray(i);
    // Deliberate quirk: `utf16Codepoint` (which takes u16 units) is applied to
    // raw u8 bytes here. This branch is dead when USE_SIMDUTF is true.
    const n = Math.trunc(utf8Remaining.length / 2);
    if (n === 0) {
      // lone trailing non-ASCII byte; count it as one UTF-16 unit and stop
      count++;
      utf8Remaining = utf8Remaining.subarray(1);
      continue;
    }
    let pair: [u16, u16] = [0, 0];
    pair = [load16(utf8Remaining, 0), pair[1]];
    if (n >= 2) pair = [pair[0], load16(utf8Remaining, 2)];
    const replacement = utf16Codepoint(subarray([pair[0], pair[1]], 0, Math.min(n, 2)));
    count += replacement.len;
    utf8Remaining = utf8Remaining.subarray(Math.min(replacement.utf8Width(), utf8Remaining.length));
  }
  return count + utf8Remaining.length;
}

/**
 * Append `cp` to `buf` as 1 to 4 bytes of WTF-8. Lone-surrogate code points pass through as the
 * three bytes that they would have in UTF-8.
 */
export function pushCodepointWtf8(buf: Pinned<Buf>, cp: u32): void {
  "use inline";
  const bytes = zeros(4);
  const len = encodeWtf8Rune(bytes, cp);
  buf.add(bytes.subarray(0, len));
}

/**
 * Convert potentially ill-formed UTF-8 or UTF-16 bytes to a Unicode Codepoint.
 * Invalid codepoints are replaced with `zero` parameter
 * This is a clone of esbuild's decodeWTF8Rune
 * which was a clone of golang's "utf8.DecodeRune" that was modified to decode using WTF-8 instead.
 * Asserts a multi-byte codepoint
 */
export function decodeWtf8RuneTMultibyte<
  OfT extends {
    bitor(self: U, other: U): U;
    shl(self: U, other: u32): U;
    from2_2(self: u8): U;
    lt(self: U, other: U): boolean;
    gt(self: U, other: U): boolean;
  },
  U extends number,
>(p: Bytes, len: u8, zero: U, ofT: OfT): U {
  const s = p[1];
  if ((s & 192) !== 128) return zero;
  if (len === 2) {
    const cp = ofT.bitor(ofT.shl(ofT.from2_2(p[0] & 31), 6), ofT.from2_2(s & 63));
    if (ofT.lt(cp, 128 as U)) return zero;
    return cp;
  }
  const s2 = p[2];
  if ((s2 & 192) !== 128) return zero;
  if (len === 3) {
    const cp = ofT.bitor(ofT.bitor(ofT.shl(ofT.from2_2(p[0] & 15), 12), ofT.shl(ofT.from2_2(s & 63), 6)), ofT.from2_2(s2 & 63));
    // 0x800 doesn't fit in u8; compare via FromU32 helper.
    if (ofT.lt(cp, 0x800 as U)) return zero;
    return cp;
  }
  const s3 = p[3];
  if ((s3 & 192) !== 128) return zero;
  const cp = ofT.bitor(
    ofT.bitor(ofT.bitor(ofT.shl(ofT.from2_2(p[0] & 7), 18), ofT.shl(ofT.from2_2(s & 63), 12)), ofT.shl(ofT.from2_2(s2 & 63), 6)),
    ofT.from2_2(s3 & 63),
  );
  if (ofT.lt(cp, 0x10000 as U) || ofT.gt(cp, 0x10ffff as U)) return zero;
  return cp;
}

export class ThrownToUTF16Error {
  constructor(readonly error: ToUTF16Error) {}
}
