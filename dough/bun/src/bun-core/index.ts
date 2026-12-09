"use on demand";
import { indexOfUnit, lastIndexOfUnit } from "../../rust/alike.ts";
import { Buf, indexOfChar, lastIndexOfChar, memmem, twoBytes, zeros } from "../../rust/buf.ts";
import {
  type Bytes,
  bytesOf,
  isAsciiAlphanumeric,
  isAsciiBlank,
  isAsciiHexDigit,
  isAsciiLetter,
  isSame,
  isText,
  kept,
  startsWithText,
} from "../../rust/bytes.ts";
import { USIZE_MAX, unreachable } from "../../rust/core.ts";
import { copyAsciiPrefix, isAscii, isSameInAnyCase } from "../../rust/highway.ts";
import { saturatingSubU64 } from "../../rust/integers.ts";
import { positionFrom } from "../../rust/lists.ts";
import { storedAll, untilNul } from "../../rust/pointers.ts";
import { nanoseconds } from "../../rust/system.ts";
import { makeOnce } from "../../rust/threads.ts";
import { Vec, filled, only, pinned, vecOf } from "../../rust/vec.ts";
import { Wide } from "../../rust/wide.ts";
import { ch, letters, load16, load32, load64, subarray, u64 } from "dough";
import { ExternalString, VersionTag as Tag, VersionType } from "../ahead.ts";
import { isIdentifierContinue } from "./fmt.ts";
import { containsChar, immutableLastIndexOfChar, indexOf, indexOfAny, indexOfCharUsize } from "./string/immutable.ts";
import { behaviorEq } from "../common/answers.ts";
import { put16, put4, put8 } from "../common/members.ts";
import { Repository, ResolutionValue, VersionedURLType } from "../install-types/resolver-hooks.ts";
import { type Cow, CowKind } from "../model/alloc/borrow.ts";
import { uname } from "../model/core/ffi.ts";
import { BorrowedBuf } from "../model/core/io/borrowed-buf.ts";
import { newOnce } from "../model/core/util.ts";
import {
  appendBehind,
  appendBehind2,
  appendBehind_U32UnitFn,
  appendBehind_U8ResultUsizeSysErrorErrorFn,
  appendBehind_U8UnitFn,
} from "../model/core/vec.ts";
import "../model/highway.ts";
import type { Utsname } from "../model/libc/unix/linux-like.ts";
import { simdutfValidateAsciiWithErrors } from "../model/simdutf-sys/simdutf.ts";
import { STATUS_SUCCESS, WithUtf8Len, fromLatin1, leWithReplacement, toUtf8, withErrorsLe_230 } from "../simdutf-sys/simdutf.ts";
import { ThrownAnyPostgresError } from "../sql/postgres/any-postgres-error.ts";

export function getValueOfCodeUnits(codeUnits: CodeUnits): Bytes {
  switch (codeUnits.kind) {
    case CodeUnitsKind.U8:
      return codeUnits.value;
    default:
      unreachable();
  }
}

export function getValueOfCodeUnits_2(codeUnitss: CodeUnits): Lasting<u16[]> {
  switch (codeUnitss.kind) {
    case CodeUnitsKind.U16:
      return codeUnitss.value;
    default:
      unreachable();
  }
}

export function u16FromU8(self: u8): u16 {
  return self;
}

export function u8FromU8(self: u8): u8 {
  return self;
}

/**
 * Extend `v` by `n` elements, each produced by `f(i)` for `i in 0..n`.
 *
 * Like `for i in 0..n { v.push(f(i)) }`, but the iterator is `TrustedLen`, so `extend` reserves once.
 *
 * Panic-safety: if `f` panics at index `k`, `v.len()` is left at its
 * original value plus `k` — every exposed element is initialized, and the
 * partially-written tail stays in spare capacity (never dropped).
 */
export function extendFromFn<T_>(v: Pinned<Vec<T_>>, n: usize, f: (a: usize) => T_): void {
  "use inline";
  for (let i = 0; i < n; i++) v.push(f(i));
}

/** `vec![0; len]` that reports a refusal. The allocator does not touch pages that are new from the OS. */
export function tryZeroed(len: usize): Vec<u64> {
  "use inline";
  const zeroed = filled(len, 0n);
  return vecOf<u64>(zeroed);
}

/**
 * Extend `v` by `n` `T.default()` elements and return a mutable slice
 * of the newly-appended tail (`&mut v[prev_len .. prev_len + n]`).
 *
 * The default-fill keeps every exposed `T` valid even if the
 * caller bails partway through writing.
 */
export function growDefault(v: Pinned<Vec<ExternalString>>, n: usize): Lasting<ExternalString[]> {
  "use inline";
  const prev = v.length;
  extendFromFn(v, n, given => ExternalString.default2());
  return subarray(v.room, prev, v.length);
}

/**
 * Drop the first `n` elements of `v` in place via overlapping memmove
 * (`copyWithin(n.., 0)`) + `truncate`, retaining capacity. Equivalent
 * to `v.drain(..n)` for `T: Copy` but without the iterator machinery.
 *
 * `n == 0` is a no-op; `n >= len` degenerates to `clear()` (capacity
 * retained). All current callers are `Vec<u8>` ring/line buffers
 * shifting a consumed prefix down after a partial write/parse.
 */
export function drainFront(v: Pinned<Buf>, n: usize): void {
  "use inline";
  if (n === 0) return;
  const len = v.length;
  if (n >= len) {
    v.length = 0;
    return;
  }
  v.room.copyWithin(0, n, v.length);
  v.truncate(len - n);
}

/**
 * View `v[len..capacity]` as a write-only `&mut [u8]` for an FFI /
 * syscall producer to fill. Pair with `commitSpare` (or use
 * `fillSpare` which does both).
 */
export function spareBytesMut(v: Pinned<Buf>): Bytes {
  "use inline";
  const spare = v.room.subarray(v.length);
  return spare.subarray(0);
}

/**
 * Advance `v.len()` by `n` after a producer has initialized the first
 * `n` bytes of `spareBytesMut``(v)`.
 */
export function commitSpare(v: Pinned<Buf>, n: usize): void {
  v.length += n;
}

/**
 * One-shot "reserve → hand spare bytes to producer → commit" combinator.
 *
 * If `minSpare > 0`, reserves at least that many spare bytes first.
 * Calls `f` with the spare-capacity slice; `f` must return
 * `(bytesWritten, payload)` — `bytesWritten` is committed via
 * `commitSpare` and `payload` is returned to the caller. Return
 * `(0, payload)` to commit nothing (e.g. on a producer error).
 */
export function fillSpare(v: Pinned<Buf>, minSpare: usize, f: (a: Bytes) => [usize, true | ThrownAnyPostgresError]): void {
  "use inline";
  if (minSpare > 0) v.reserve(minSpare);
  const [n, r] = f(spareBytesMut(v));
  commitSpare(v, n);
  if (r instanceof ThrownAnyPostgresError) throw r;
}

/** Appends what `fill` writes to its cursor: the spare capacity of `v`, up to `max` items. */
export function appendWith<T_ extends number, R>(
  v: Pinned<Vec<T_>>,
  max: usize,
  fill: (a: Pinned<BorrowedBuf<T_, Lasting<T_[]>>>) => R,
): R {
  "use inline";
  return appendBehind<R, T_>(v, max, (given, spare) => fill(spare));
}

/** Appends what `fill` writes to its cursor: the spare capacity of `v`, up to `max` items. */
export function appendWith_U32UnitFn(v: Pinned<Vec<u32>>, max: usize, fill: (a: Pinned<BorrowedBuf<u32, Lasting<u32[]>>>) => void): void {
  "use inline";
  appendBehind_U32UnitFn(v, max, (given, spare) => {
    fill(spare);
  });
}

/** Appends what `fill` writes to its cursor: the spare capacity of `v`, up to `max` items. */
export function appendWith2<R>(v: Pinned<Buf>, max: usize, fill: (a: Pinned<BorrowedBuf<u8, Bytes>>) => R): R {
  "use inline";
  return appendBehind2<R>(v, max, (given, spare) => fill(spare));
}

/** Appends what `fill` writes to its cursor: the spare capacity of `v`, up to `max` items. */
export function appendWith_U8ResultUsizeSysErrorErrorFn(
  v: Pinned<Buf>,
  max: usize,
  fill: (a: Pinned<BorrowedBuf<u8, Bytes>>) => usize,
): usize {
  "use inline";
  return appendBehind_U8ResultUsizeSysErrorErrorFn(v, max, (given, spare) => fill(spare));
}

/** Appends what `fill` writes to its cursor: the spare capacity of `v`, up to `max` items. */
export function appendWith_U8UnitFn(v: Pinned<Buf>, max: usize, fill: (a: Pinned<BorrowedBuf<u8, Bytes>>) => void): void {
  "use inline";
  appendBehind_U8UnitFn(v, max, (given, spare) => {
    fill(spare);
  });
}

export type Timer = u64;

export function timerStart(): Timer {
  return nanoseconds(true);
}

export function timerRead(self: Timer): u64 {
  "use inline";
  return new Wide(saturatingSubU64(nanoseconds(true), self), 0n).low;
}

/** ICU `U16_LEAD`: high surrogate for a supplementary code point. */
function u16Lead(supplementary: u32): u16 {
  "use inline";
  return ((supplementary >>> 10) + 55232) & 0xffff;
}

/** ICU `U16_TRAIL`: low surrogate for a supplementary code point. */
function u16Trail(supplementary: u32): u16 {
  return (supplementary & 0x3ff) | 56320;
}

/** `[U16_LEAD(c), U16_TRAIL(c)]` for a supplementary code point. */
export function encodeSurrogatePair(supplementary: u32): [u16, u16] {
  return [u16Lead(supplementary), u16Trail(supplementary)];
}

/**
 * Append `cp` to `buf` as 1 or 2 UTF-16 code units (BMP vs surrogate
 * pair). Lone-surrogate code points pass through unchanged (WTF-16).
 */
export function pushCodepointUtf16(buf: Pinned<Vec<u16>>, cp: u32): void {
  "use inline";
  if (cp <= 0xffff) {
    buf.push(cp & 0xffff);
    return;
  }
  const parts = encodeSurrogatePair(cp);
  buf.pushAll(parts[0], parts[1]);
}

/**
 * Byte length of `input` after replacing every
 * occurrence of `needle` with `replacement`. Empty `needle` ⇒ `input.len()`
 * (matches every existing caller's expectation).
 */
export function replacementSize(input: Bytes, needle: Bytes, replacement: Bytes): usize {
  if (needle.length === 0) return input.length;
  let size: usize = input.length;
  let i: usize = 0;
  for (;;) {
    const pos = memmem(input.subarray(i), needle);
    if (pos === null) break;
    size = size - needle.length + replacement.length;
    i += pos + needle.length;
  }
  return size;
}

/**
 * Write `input` into `output` replacing every `needle`
 * with `replacement`; returns the number of replacements made. `output`
 * must be at least `replacementSize``(input, needle, replacement)` bytes.
 */
export function replace(input: Bytes, needle: Bytes, replacement: Bytes, output: Bytes): usize {
  if (needle.length === 0) {
    output.set(input);
    return 0;
  }
  let i: usize = 0;
  let o: usize = 0;
  let count: usize = 0;
  for (;;) {
    const pos = memmem(input.subarray(i), needle);
    if (pos !== null) {
      output.set(input.subarray(i, i + pos), o);
      o += pos;
      output.set(replacement, o);
      o += replacement.length;
      i += pos + needle.length;
      count++;
    } else {
      output.set(input.subarray(i), o);
      return count;
    }
  }
}

/**
 * Allocating replace-all — `replacementSize` + `replace`
 * fused. Returns a fresh `Vec` (sized exactly to the result; no realloc).
 */
export function replaceOwned(input: Bytes, needle: Bytes, replacement: Bytes): Buf {
  if (needle.length === 0) return Buf.of(input);
  const out = pinned(new Buf(replacementSize(input, needle, replacement)));
  let i: usize = 0;
  for (;;) {
    const pos = memmem(input.subarray(i), needle);
    if (pos === null) break;
    out.add(input.subarray(i, i + pos));
    out.add(replacement);
    i += pos + needle.length;
  }
  out.add(input.subarray(i));
  return out.moved();
}

export function replaceCharInPlace(text: Bytes, from: u8, to: u8): void {
  const from2 = u8FromU8(from);
  const to2 = u8FromU8(to);
  // An unconditional store is what lets this be vectorized.
  const replace = (unit: u8): u8 => {
    if (behaviorEq(unit, from2)) return to2;
    return unit;
  };
  if (text.length < 16) {
    for (let i = 0; i < text.length; i++) {
      const next = replace(text[i]);
      text[i] = next;
    }
    return;
  }
  const last = kept(text.subarray(text.length - 16));
  const count = Math.trunc(text.length / 16);
  for (let i = 0; i < count; i++) {
    const chunk = text.subarray(i * 16, (i + 1) * 16);
    const all = pinned(new Buf());
    all.reserve(16);
    for (let i2 = 0; i2 < 16; i2++) all.push(replace(chunk[i2]));
    put16(chunk, 0, all.bytes());
  }
  // Overlaps the chunk before it, in place of a scalar loop.
  if (text.length >= 16) {
    const end = text.subarray(text.length - 16);
    const all = pinned(new Buf());
    all.reserve(16);
    for (let i = 0; i < 16; i++) all.push(replace(last[i]));
    put16(end, 0, all.bytes());
  }
}

/** `replaceCharInPlace` on a copy, if there is anything to replace. */
export function replaceChar(text: Bytes, from: u8, to: u8): Cow<Bytes, Pinned<Buf>> {
  "use inline";
  if (!containsChar(text, from)) return { kind: CowKind.Borrowed, value: text };
  const text2 = pinned(Buf.of(text));
  replaceCharInPlace(text2.bytes(), from, to);
  return { kind: CowKind.Owned, value: text2 };
}

/**
 * Naive O(n·m) windowed
 * case-insensitive ASCII substring search (callers are cold path-lookup
 * on macOS/Windows where the FS is case-insensitive).
 */
export function containsCaseInsensitiveAscii(haystack: Bytes, needle: Bytes): boolean {
  "use inline";
  if (needle.length > haystack.length) return false;
  let start: usize = 0;
  while (start + needle.length <= haystack.length) {
    if (isSameInAnyCase(haystack.subarray(start, start + needle.length), needle, false)) return true;
    start++;
  }
  return false;
}

/**
 * `const fn` byte-slice equality — slice `==` is not `const` on stable, so
 * const-context callers (clap param-name lookup, MultiArrayList field-name
 * reflection, host-fn error-set parsing) need the manual len-check + while
 * loop. Runtime callers should prefer plain `==` (lowers to `memcmp`).
 */
export function constBytesEq(a: Bytes, b: Bytes): boolean {
  "use inline";
  if (a.length !== b.length) return false;
  let i: usize = 0;
  while (i < a.length) {
    if (a[i] !== b[i]) return false;
    i++;
  }
  return true;
}

/** `const fn` `&str` equality via `constBytesEq`. */
export function constStrEq(a: string, b: string): boolean {
  "use inline";
  return constBytesEq(bytesOf(a), bytesOf(b));
}

export function isAllAscii(slice: Bytes): boolean {
  "use inline";
  // Short-string fast path: for ≤32 bytes the scalar loop wins. Without
  // cross-LTO the FFI path is Rust → `simdutf__validate_ascii` shim
  // (push/mov/pop/jmp) → `simdutf::validate_ascii` (runtime CPU-dispatch
  // vtable load + indirect call) → impl; on the `path.dirname` micro the
  // 2-hop dispatch was ~60% of the SIMD work for 14-byte inputs.
  if (slice.length <= 32) return slice.every(x => x < 128);
  return isAscii(slice);
}

/**
 * Byte index of the first non-ASCII byte, or None if all-ASCII.
 * simdutf-backed. The canonical `bun.strings.firstNonASCII` is
 * `firstNonAscii` (`Option<u32>`), a thin view over
 * this; `_usize` is the raw form for callers that index with the result.
 */
export function firstNonAsciiUsize(slice: Bytes): usize | null {
  "use inline";
  // Short-string fast path: see is_all_ascii() above for the FFI-dispatch
  // cost rationale. position() autovectorizes; ≤32B beats the shim.
  if (slice.length <= 32) return positionFrom(0, slice.length, i => slice[i] >= 128);
  const r = simdutfValidateAsciiWithErrors(slice, slice.length);
  if (r.status === STATUS_SUCCESS) return null;
  return r.count;
}

/**
 * Encode a code point as WTF-8 (UTF-8 that permits unpaired surrogates).
 * Returns bytes written (1..=4). Port of `encodeWTF8Rune`.
 */
export function encodeWtf8Rune(out: Bytes, cp: u32): usize {
  if (cp < 128) {
    out[0] = cp & 255;
    return 1;
  }
  if (cp < 0x800) {
    out[0] = 192 | ((cp >>> 6) & 255);
    out[1] = 128 | (cp & 63);
    return 2;
  }
  if (cp < 0x10000) {
    out[0] = 224 | ((cp >>> 12) & 255);
    out[1] = 128 | ((cp >>> 6) & 63);
    out[2] = 128 | (cp & 63);
    return 3;
  }
  out[0] = 240 | ((cp >>> 18) & 255);
  out[1] = 128 | ((cp >>> 12) & 63);
  out[2] = 128 | ((cp >>> 6) & 63);
  out[3] = 128 | (cp & 63);
  return 4;
}

/** ICU `U16_SURROGATE_OFFSET` = `(0xD800 << 10) + 0xDC00 - 0x10000`. */
const U16_SURROGATE_OFFSET: u32 = (55296 << 10) + 56320 - 0x10000;

/** ICU `U16_IS_LEAD` — high (lead) surrogate `0xD800..=0xDBFF`. */
export function u16IsLead(c: u16): boolean {
  return (c & 64512) === 55296;
}

/** ICU `U16_IS_TRAIL` — low (trail) surrogate `0xDC00..=0xDFFF`. */
export function u16IsTrail(c: u16): boolean {
  return (c & 64512) === 56320;
}

/**
 * ICU `U16_GET_SUPPLEMENTARY` — combine a *known-valid* lead+trail into a
 * supplementary code point. Caller must have already checked
 * `u16IsLead`/`u16IsTrail`.
 */
export function u16GetSupplementary(lead: u16, trail: u16): u32 {
  "use inline";
  return ((lead << 10) + trail - U16_SURROGATE_OFFSET) >>> 0;
}

/**
 * Validate-then-combine: `Some(supplementary)` iff `lead` is a high
 * surrogate **and** `trail` is a low surrogate.
 */
export function decodeSurrogatePair(lead: u16, trail: u16): u32 | null {
  "use inline";
  if (u16IsLead(lead) && u16IsTrail(trail)) return u16GetSupplementary(lead, trail);
  return null;
}

/**
 * Decode one code point from `input[0..]`, replacing any unpaired
 * surrogate with U+FFFD. Returns `(code_point, units_consumed ∈ {1,2})`.
 * `input` must be non-empty.
 */
function decodeUtf16WithFffd(input: Lasting<u16[]>): [u32, u8] {
  "use inline";
  const c = input[0];
  if (u16IsLead(c)) {
    if (1 < input.length) {
      const inputC = input[1];
      if (u16IsTrail(inputC)) return [u16GetSupplementary(c, inputC), 2];
    }
    return [65533, 1];
  }
  if (u16IsTrail(c)) return [65533, 1];
  return [c, 1];
}

/**
 * Decode one code point from `input[0..]` with **WTF-16 pass-through**:
 * well-formed pairs are combined; *unpaired* surrogates are returned
 * verbatim (so the caller can re-encode them as 3-byte WTF-8).
 * Returns `(code_point, units_consumed ∈ {1,2})`. `input` must be non-empty.
 */
export function decodeWtf16Raw(input: Lasting<u16[]>): [u32, u8] {
  "use inline";
  const c = input[0];
  if (u16IsLead(c)) {
    if (1 < input.length) {
      const inputC = input[1];
      if (u16IsTrail(inputC)) return [u16GetSupplementary(c, inputC), 2];
    }
  }
  return [c, 1];
}

function latin1ToCodepointBytesAssumeNotAscii(c: u8): Bytes {
  "use inline";
  return twoBytes(192 | (c >> 6), 128 | (c & 63));
}

function appendLatin1AsUtf8(list: Pinned<Buf>, latin12: WithUtf8Len<u8, Bytes>): void {
  "use inline";
  list.reserve(latin12.utf8Len);
  appendWith_U8UnitFn(list, USIZE_MAX, out => {
    toUtf8(latin12, out);
  });
}

/** Port of `allocateLatin1IntoUTF8WithList`. */
export function allocateLatin1IntoUtf8WithList(list: Pinned<Buf>, offsetIntoList: usize, latin12: Bytes): Buf {
  list.truncate(offsetIntoList);
  appendLatin1AsUtf8(list, WithUtf8Len.latin1(latin12));
  return list.moved();
}

/** Port of `toUTF8FromLatin1` — None if input is already ASCII. */
export function toUtf8FromLatin1(latin12: Bytes): Pinned<Buf> | null {
  const input = WithUtf8Len.latin1(latin12);
  if (input.utf8Len === latin12.length) return null;
  const utf82 = pinned(new Buf());
  appendLatin1AsUtf8(utf82, input);
  return utf82;
}

/**
 * Slow-path fallback for unpaired surrogates (port of `toUTF8ListWithTypeBun` core loop).
 * Unpaired surrogates are replaced with U+FFFD, matching `utf16CodepointWithFFFDAndFirstInputChar`.
 */
function appendWtf8FromUtf16(list: Pinned<Buf>, utf16: Lasting<u16[]>): void {
  let i: usize = 0;
  const buf = zeros(4);
  while (i < utf16.length) {
    const [cp, adv]: [u32, u8] = decodeUtf16WithFffd(subarray(utf16, i));
    i += adv;
    const n = encodeWtf8Rune(buf, cp);
    list.add(buf.subarray(0, n));
  }
}

export function appendUtf16AsUtf8(list: Pinned<Buf>, utf16: WithUtf8Len<u16, Lasting<u16[]>>): void {
  list.reserve(utf16.utf8Len);
  const result = appendWith2(list, USIZE_MAX, out => withErrorsLe_230(utf16, out));
  if (!result.isSuccessful()) appendWtf8FromUtf16(list, utf16.slice);
}

export function toUtf8Alloc(utf16: Lasting<u16[]>): Buf {
  const input = WithUtf8Len.utf16(utf16);
  const list = pinned(new Buf(input.utf8Len + 16));
  appendUtf16AsUtf8(list, input);
  return list.moved();
}

/**
 * Transcode raw UTF-16-LE *bytes* (no alignment requirement) to a fresh
 * UTF-8 `Vec`.
 *
 * `toUtf8Alloc` takes `&[u16]`, but constructing a `&[u16]` from a
 * `&[u8]` whose pointer is not 2-byte-aligned is immediate language-level
 * UB (`core::slice::from_raw_parts` requires `data` be aligned for `T`),
 * regardless of how the consumer reads the memory. Callers that hold a
 * `Vec<u8>` / `&[u8]` of LE bytes (e.g. BOM-stripping a file buffer) MUST
 * route through this helper instead of casting.
 *
 * An odd trailing byte is dropped.
 */
export function toUtf8AllocFromLeBytes(leBytes: Bytes): Buf {
  const count = Math.trunc(leBytes.length / 2);
  if (0 === count) return new Buf();
  const aligned = pinned(new Vec<u16>());
  aligned.reserve(count);
  for (let i = 0; i < count; i++) aligned.push(load16(leBytes.subarray(i * 2, (i + 1) * 2), 0));
  return toUtf8Alloc(aligned.all());
}

export function toUtf8AppendToList(list: Pinned<Buf>, utf16: Lasting<u16[]>): void {
  "use inline";
  const input = WithUtf8Len.utf16(utf16);
  list.reserve(input.utf8Len + 16);
  appendUtf16AsUtf8(list, input);
}

/**
 * Result of an encode-into-fixed-buffer operation. Port of `EncodeIntoResult`.
 * `written` can be exactly 2^32, JSC's max ArrayBuffer size.
 * The C++ mirror is `TextEncoderEncodeIntoResult` in `headers-handwritten.h`.
 */
class EncodeIntoResult implements Value {
  constructor(
    readonly read: usize,
    readonly written: usize,
  ) {}

  static default(): EncodeIntoResult {
    return new EncodeIntoResult(0, 0);
  }
}

/**
 * Port of `elementLengthUTF16IntoUTF8`: the exact UTF-8 byte length of a
 * UTF-16 (LE) input, charging 3 bytes (U+FFFD) per unpaired surrogate,
 * which is exactly what `copyUtf16IntoUtf8` / `toUtf8Alloc` write.
 */
export function elementLengthUtf16IntoUtf8(utf16: Lasting<u16[]>): usize {
  return leWithReplacement(utf16);
}

/** Port of `elementLengthLatin1IntoUTF8`. */
export function elementLengthLatin1IntoUtf8(latin12: Bytes): usize {
  if (latin12.length <= 32) {
    const x = latin12.length;
    let count = 0;
    for (const item of latin12) {
      if (item < 128) continue;
      count++;
    }
    return x + count;
  }
  return fromLatin1(latin12);
}

/**
 * Port of `copyUTF16IntoUTF8` — encode UTF-16 into a fixed-size UTF-8 buffer.
 * Unpaired surrogates are replaced with U+FFFD (matches `utf16CodepointWithFFFD`).
 * Returns units read / bytes written. Caller is responsible for sizing `buf`.
 */
export function copyUtf16IntoUtf8(buf: Bytes, utf16: Lasting<u16[]>): EncodeIntoResult {
  if (utf16.length === 0 || buf.length === 0) return EncodeIntoResult.default();
  const utf162 = utf16WithinReach(utf16, buf);
  const input = WithUtf8Len.utf16WorstCase(utf162, buf.length) ?? WithUtf8Len.utf16WithReplacement(utf162);
  return copyUtf16IntoUtf8WithUtf8Len(buf, input);
}

/** A unit takes at least a byte, so no more can be written to `buf`. One more can complete a surrogate pair. */
function utf16WithinReach(utf16: Lasting<u16[]>, buf: Bytes): Lasting<u16[]> {
  "use inline";
  return subarray(utf16, 0, Math.min(utf16.length, buf.length + 1));
}

function copyUtf16IntoUtf8WithUtf8Len(buf: Bytes, input: WithUtf8Len<u16, Lasting<u16[]>>): EncodeIntoResult {
  const utf16 = input.slice;
  if (utf16.length === 0 || buf.length === 0) return EncodeIntoResult.default();
  // Fast path: if buf can definitely hold the whole conversion, try simdutf.
  if (input.utf8Len <= buf.length) {
    const r = withErrorsLe_230(input, pinned(new BorrowedBuf<u8, Bytes>(buf, 0)));
    if (r.isSuccessful()) return new EncodeIntoResult(utf16.length, r.count);
  }
  // Scalar path (handles unpaired surrogates + partial-buffer fill).
  let read: usize = 0;
  let written: usize = 0;
  const tmp = zeros(4);
  while (read < utf16.length) {
    const [cp, adv]: [u32, u8] = decodeUtf16WithFffd(subarray(utf16, read));
    const n = encodeWtf8Rune(tmp, cp);
    if (written + n > buf.length) break;
    buf.set(tmp.subarray(0, n), written);
    written += n;
    read += adv;
  }
  return new EncodeIntoResult(read, written);
}

/** Port of `copyLatin1IntoUTF8` — encode Latin-1 into a fixed-size UTF-8 buffer. */
export function copyLatin1IntoUtf8(buf: Bytes, latin12: Bytes): EncodeIntoResult {
  if (latin12.length <= 16 && latin12.length <= buf.length && copyShortAscii(buf, latin12))
    return new EncodeIntoResult(latin12.length, latin12.length);
  if (latin12.length >= MIN_LEN_FOR_SIMDUTF && latin12.length <= buf.length) {
    const input = WithUtf8Len.latin1(latin12);
    if (buf.length >= input.utf8Len) {
      const out = pinned(new BorrowedBuf<u8, Bytes>(buf, 0));
      toUtf8(input, out);
      return new EncodeIntoResult(latin12.length, out.filled);
    }
  }
  return copyLatin1IntoUtf8StopOnNonAscii(buf, latin12);
}

const MIN_LEN_FOR_SIMDUTF: usize = 64;

/**
 * Copies at most 16 bytes with two loads and two stores that overlap. Writes nothing and
 * returns false unless all of `src` is ASCII. `dst` is at least as long as `src`.
 */
function copyShortAscii(dst: Bytes, src: Bytes): boolean {
  "use inline";
  const n = src.length;
  const dst2 = dst.subarray(0, n);
  if (src.length >= 8 && src.length >= 8) {
    const first = kept(src.subarray(0, 8));
    const last = kept(src.subarray(src.length - 8));
    if (((load64(first, 0) | load64(last, 0)) & 0x8080808080808080n) !== 0n) return false;
    const next = kept(first);
    if (dst2.length < 8) unreachable();
    put8(dst2, 0, next);
    const next2 = kept(last);
    if (dst2.length < 8) unreachable();
    put8(dst2, dst2.length - 8, next2);
  } else if (src.length >= 4 && src.length >= 4) {
    const first = kept(src.subarray(0, 4));
    const last = kept(src.subarray(src.length - 4));
    if (((load32(first, 0) | load32(last, 0)) & 0x80808080) !== 0) return false;
    const next = kept(first);
    if (dst2.length < 4) unreachable();
    put4(dst2, 0, next);
    const next2 = kept(last);
    if (dst2.length < 4) unreachable();
    put4(dst2, dst2.length - 4, next2);
  } else if (n > 0) {
    // The first, the middle and the last of one, two or three bytes are all of them.
    const first = src[0];
    const middle = src[Math.trunc(n / 2)];
    const last = src[n - 1];
    if ((first | middle | last) >= 128) return false;
    dst2[0] = first;
    dst2[Math.trunc(n / 2)] = middle;
    dst2[n - 1] = last;
  }
  return true;
}

/** Port of `copyLatin1IntoUTF8StopOnNonASCII`. */
function copyLatin1IntoUtf8StopOnNonAscii(buf_: Bytes, latin1_: Bytes): EncodeIntoResult {
  let written: usize = 0;
  let read: usize = 0;
  while (written < buf_.length && read < latin1_.length) {
    const n = Math.min(buf_.length - written, latin1_.length - read);
    const copied = copyAsciiPrefix(latin1_.subarray(read, read + n), buf_.subarray(written, written + n));
    written += copied;
    read += copied;
    if (copied === n) break;
    if (buf_.length - written < 2) break;
    buf_.set(latin1ToCodepointBytesAssumeNotAscii(latin1_[read]), written);
    written += 2;
    read++;
  }
  return new EncodeIntoResult(read, written);
}

/**
 * Narrow ASCII-only `src` into `dst`. Returns `Some(&mut dst[..src.len()])`
 * iff every unit is `< 0x80` and `dst.len() >= src.len()`; otherwise `null`
 * (partial writes to `dst` are not rolled back). Composes `firstNonASCII16`
 * + `copyU16IntoU8`.
 */
export function narrowAsciiU16(src: Lasting<u16[]>, dst: Bytes): Bytes | null {
  "use inline";
  if (src.length > dst.length) return null;
  const dst2 = dst.subarray(0, src.length);
  const count = Math.min(dst2.length, src.length);
  for (let i = 0; i < count; i++) {
    const u = src[i];
    if (u >= 128) return null;
    dst2[i] = u & 255;
  }
  return dst2;
}

export function eqlCaseInsensitiveAsciiCheckLength(a: Bytes, b: Bytes): boolean {
  return isSameInAnyCase(a, b, true);
}

/**
 * Haystacks are 6-12
 * const literals; `#[inline]` lets LLVM unroll back to the original
 * short-circuit chain. For key→value dispatch use `in_map_case_insensitive`.
 */
export function eqlAnyCaseInsensitiveAscii(needle: Bytes, haystack: Lasting<Bytes[]>): boolean {
  return haystack.some(x => isSameInAnyCase(needle, x, true));
}

export function startsWithUuid(s: Bytes): boolean {
  // 8-4-4-4-12 hex with dashes
  if (s.length < 36) return false;
  for (let i = 0; i < 36; i++) {
    const b = s[i];
    const ok = i === 8 || i === 13 || i === 18 || i === 23 ? b === ch("-") : isAsciiHexDigit(b);
    if (!ok) return false;
  }
  return true;
}

export function isUuid(s: Bytes): boolean {
  "use inline";
  return s.length === 36 && startsWithUuid(s);
}

export function startsWithNpmSecret(s: Bytes): usize {
  // Case-insensitive
  // `npm`, then `_` or `s_`/`S_`, then 36..=48 alnum. Returns consumed length or 0.
  if (s.length < 3) return 0;
  if (!(s[0] === ch("n") || s[0] === ch("N"))) return 0;
  if (!(s[1] === ch("p") || s[1] === ch("P"))) return 0;
  if (!(s[2] === ch("m") || s[2] === ch("M"))) return 0;
  let i: usize = 3;
  if (i < s.length && (s[i] === ch("s") || s[i] === ch("S"))) i++;
  if (i >= s.length || s[i] !== ch("_")) return 0;
  i++;
  const prefixLen = i;
  while (i < s.length && i - prefixLen < 48 && isAsciiAlphanumeric(s[i])) i++;
  if (i - prefixLen < 36) return 0;
  return i;
}

function startsWithRedactedItem(text: Bytes, bytes: Bytes): [usize, usize] | null {
  if (text.length < bytes.length || !isSame(text.subarray(0, bytes.length), bytes)) return null;
  let whitespace: boolean = false;
  let offset: usize = bytes.length;
  while (offset < text.length && isAsciiBlank(text[offset])) {
    offset++;
    whitespace = true;
  }
  if (offset === text.length) return null;
  const cont = isIdentifierContinue(text[offset]);
  // must be another identifier
  if (!whitespace && cont) return null;
  // `null` is not returned after this point. Redact to the next
  // newline if anything is unexpected
  if (cont) {
    const rest = text.subarray(offset);
    return [offset, indexOfCharUsize(rest, 10) ?? rest.length];
  }
  offset++;
  let end: usize = offset;
  while (end < text.length && isAsciiBlank(text[end])) end++;
  if (end === text.length) return [offset, text.length - offset];
  const q = text[end];
  if (q === ch("'") || q === ch('"') || q === ch("`")) {
    // attempt to find closing
    const opening = end;
    end++;
    while (end < text.length) {
      const c = text[end];
      if (c === ch("\\")) {
        // skip
        // closing
        end++;
        end++;
      } else {
        if (c === q) return [opening + 1, end - 1 - opening];
        end++;
      }
    }
    const rest: Bytes = text.subarray(offset);
    return [offset, indexOfCharUsize(rest, 10) ?? rest.length];
  }
  const rest: Bytes = text.subarray(offset);
  return [offset, indexOfCharUsize(rest, 10) ?? rest.length];
}

/** Returns offset and length of first secret found. */
export function startsWithSecret(str: Bytes): [usize, usize] | null {
  const r = startsWithRedactedItem(str, letters("_auth"));
  if (r !== null) return r;
  const r2 = startsWithRedactedItem(str, letters("_authToken"));
  if (r2 !== null) return r2;
  const r3 = startsWithRedactedItem(str, letters("email"));
  if (r3 !== null) return r3;
  const r4 = startsWithRedactedItem(str, letters("_password"));
  if (r4 !== null) return r4;
  const r5 = startsWithRedactedItem(str, letters("password"));
  if (r5 !== null) return r5;
  const r6 = startsWithRedactedItem(str, letters("token"));
  if (r6 !== null) return r6;
  if (startsWithUuid(str)) return [0, 36];
  const npmSecretLen = startsWithNpmSecret(str);
  if (npmSecretLen > 0) return [0, npmSecretLen];
  const r7 = findUrlUserinfo(str);
  if (r7 !== null) return r7;
  return null;
}

/**
 * Returns the `(offset, len)` of the URL's userinfo (`user:password`) that must be redacted
 * before printing, or None. `s` must start with a URL (`https://`, `git+ssh://`, ...).
 */
export function findUrlUserinfo(s: Bytes): [usize, usize] | null {
  // RFC 3986 scheme (`git+https` is one scheme) followed by `://`.
  if (!(s.length > 0 && isAsciiLetter(s[0]))) return null;
  let count = 0;
  for (const item of s) {
    if (!isUrlSchemeByte(item)) break;
    count++;
  }
  if (!startsWithText(s.subarray(count), "://")) return null;
  const schemeEnd = count + 3;
  const authorityUserinfo = findAuthorityUserinfo(s.subarray(schemeEnd));
  if (authorityUserinfo === null) return null;
  const [offset, len] = authorityUserinfo;
  return [schemeEnd + offset, len];
}

function isUrlSchemeByte(b: u8): boolean {
  "use inline";
  return isAsciiAlphanumeric(b) || b === 43 || b === 45 || b === 46;
}

/**
 * Same as [`find_url_userinfo`], but `rest` starts right after `scheme://`. The userinfo ends
 * at the last '@'. All of it is redacted, user name included, unless it is the ssh user `git`.
 */
export function findAuthorityUserinfo(rest: Bytes): [usize, usize] | null {
  // The URL ends at whitespace, so a `name@version` later in the message is not part of it.
  const end = indexOfAny(rest, letters("/?# \t\r\n"));
  if (end !== null) rest = rest.subarray(0, end);
  const at = immutableLastIndexOfChar(rest, ch("@"));
  if (at === null) return null;
  return at > 0 && !isText(rest.subarray(0, at), "git") ? [0, at] : null;
}

/**
 * Runs [`find_url_userinfo`] on each URL at or after `from` and returns the first match. The
 * returned offset is relative to the start of `s`.
 */
export function nextUrlUserinfo(s: Bytes, from: usize): [usize, usize] | null {
  for (;;) {
    const separator = indexOf(s.subarray(from), letters("://"));
    if (separator === null) break;
    const separator2 = from + separator;
    let count = 0;
    for (let i = separator2 - 1; i >= from; i--) {
      if (!isUrlSchemeByte(s[i])) break;
      count++;
    }
    // A scheme starts with a letter.
    const from3 = separator2 - count;
    let count2 = 0;
    for (let i = from3; i < separator2; i++) {
      if (isAsciiLetter(s[i])) break;
      count2++;
    }
    const start = separator2 - count + count2;
    const urlUserinfo = findUrlUserinfo(s.subarray(start));
    if (urlUserinfo !== null) {
      const [offset, len] = urlUserinfo;
      return [start + offset, len];
    }
    from = separator2 + 3;
  }
  return null;
}

/**
 * Returns the UTF-8/WTF-8 sequence length implied by a *leading* byte,
 * or **0** if the byte is not a valid lead (continuation 0x80-0xBF, or 0xF8-0xFF).
 */
export function utf8ByteSequenceLength(firstByte: u8): u8 {
  if (firstByte <= 127) return 1;
  if (firstByte >= 192 && firstByte <= 223) return 2;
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
    case 245:
    case 246:
    case 247:
      return 4;
  }
  return 0;
}

/**
 * Same table as [`utf8_byte_sequence_length`] but returns **1** for an invalid
 * lead byte, so callers can always advance ≥1 (replacement-char semantics).
 */
export function wtf8ByteSequenceLength(firstByte: u8): u8 {
  if (firstByte <= 127) return 1;
  if (firstByte >= 192 && firstByte <= 223) return 2;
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
    case 245:
    case 246:
    case 247:
      return 4;
  }
  return 1;
}

/**
 * Alias of
 * [`wtf8_byte_sequence_length`] (kept distinct for spec-faithful naming).
 */
export function wtf8ByteSequenceLengthWithInvalid(firstByte: u8): u8 {
  return wtf8ByteSequenceLength(firstByte);
}

export const enum CodeUnitsKind {
  U8,
  U16,
}
export type CodeUnits =
  { readonly kind: CodeUnitsKind.U8; readonly value: Bytes } | { readonly kind: CodeUnitsKind.U16; readonly value: Lasting<u16[]> };

export function u8Units(s: Bytes): CodeUnits {
  return { kind: CodeUnitsKind.U8, value: s };
}

export function u8IndexOfUnit(s: Bytes, unit: u8): usize | null {
  return indexOfChar(s, unit);
}

export function u8LastIndexOfUnit(s: Bytes, unit: u8): usize | null {
  return lastIndexOfChar(s, unit);
}

export function u16Units(s: Lasting<u16[]>): CodeUnits {
  return { kind: CodeUnitsKind.U16, value: s };
}

export function u16IndexOfUnit(s: Lasting<u16[]>, unit: u16): usize | null {
  return indexOfUnit(s, unit);
}

export function u16LastIndexOfUnit(s: Lasting<u16[]>, unit: u16): usize | null {
  return lastIndexOfUnit(s, unit);
}

/** Removes `/` and `\` on every platform. A native path has `bun_paths::without_trailing_sep`. */
export function withoutTrailingSlash(s: Bytes): Bytes {
  "use inline";
  let e: usize = s.length;
  while (e > 1 && (s[e - 1] === ch("/") || s[e - 1] === ch("\\"))) {
    e--;
  }
  return s.subarray(0, e);
}

export const CACHE: Lasting<u32[]> = only<u32>(0xffffffff);

/**
 * Borrow a NUL-terminated C string from an FFI pointer.
 *
 * Single audited wrapper over `CStr::from_ptr` so the ~180 raw call
 * sites in the tree funnel through one `unsafe` block. Adds a
 * `debug_assert!(!p.is_null())` — `CStr::from_ptr(null)` is instant UB,
 * so a null here is always a caller bug.
 *
 * # Safety
 * `p` must be non-null, point to a valid NUL-terminated byte sequence,
 * and the returned borrow must not outlive that allocation. The caller
 * chooses `'a` — keep it as tight as the source buffer's lifetime.
 */
export function cstr(p: Bytes | null): Bytes {
  return untilNul(p!);
}

const UTSNAME: Lasting<(Pinned<Utsname> | null)[]> = only<Pinned<Utsname> | null>(newOnce<Pinned<Utsname>>());

/**
 * Process-lifetime cached `uname(2)` result. Several callers
 * (analytics version probe, crash-handler, kernel-version checks) read
 * the same struct; cache so the binary issues exactly one syscall.
 */
export function cachedUname(): Pinned<Utsname> {
  "use inline";
  makeOnce(UTSNAME, 0, () => pinned(uname()));
  return UTSNAME[0]!;
}

/**
 * Slice up to (excluding) the first NUL byte;
 * re-exported as `bun_core::slice_to_nul`.
 */
export function sliceToNul(buf: Bytes): Bytes {
  "use inline";
  return buf.subarray(0, indexOfCharUsize(buf, 0) ?? buf.length);
}

/**
 * Heap-allocate a `T` filled with zero bytes. Safe by virtue of the
 * [`Zeroable`] bound (the all-zero bit pattern is a valid `T`).
 */
export function boxedZeroed(): Bytes {
  return zeros(32768);
}

/**
 * Borrow a fixed-size `[c_char; N]` C-struct field as `&[u8]`, truncated at
 * the first NUL (or full length if none). This is the `&[c_char]` analogue
 * of [`cstr_bytes`] for inline arrays like `utsname::release`.
 */
export function cFieldBytes(s: Lasting<i8[]>): Bytes {
  "use inline";
  const b = storedAll(s, 1, (bytes, to, at) => {
    to[at] |= bytes & 255;
  });
  return b.subarray(0, indexOfCharUsize(b, 0) ?? b.length);
}

/**
 * Unchecked all-bits-zero — escape hatch for types not yet proven
 * [`Zeroable`] (bindgen structs in `_sys` crates that
 * don't depend on `bun_core`, generic `T` where the bound can't be
 * threaded). Prefer [`zeroed`] + `impl_zeroable!` whenever the
 * type is reachable.
 *
 * # Safety
 * `T` must be inhabited at the all-zero bit pattern (same contract as
 * [`Zeroable`], but asserted per-call instead of per-type).
 */
export function zeroedUnchecked(): Pinned<ResolutionValue<u64>> {
  "use inline";
  return new ResolutionValue<u64>(
    /* uninitialized */ true,
    /* npm */ new VersionedURLType<u64>(
      [0n],
      new VersionType<u64>(
        /* major */ 0n,
        /* minor */ 0n,
        /* patch */ 0n,
        new Tag(new ExternalString([0n], 0n), new ExternalString([0n], 0n)),
      ),
    ),
    /* folder */ [0n],
    /* github */ new Repository(/* owner */ [0n], /* repo */ [0n], /* committish */ [0n], /* resolved */ [0n], /* packageName */ [0n]),
  );
}
