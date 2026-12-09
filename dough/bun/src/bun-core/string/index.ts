"use on demand";
import { areSameUnits } from "../../../rust/alike.ts";
import { Buf, bytesOf16, charIn, fourBytes, indexOfChar, listed, twoBytes, zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isAsciiHexDigit, isSame, isText, startsWith, startsWithText } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { Formatter, formatted, reversed } from "../../../rust/formatting.ts";
import { asUtf8, isAscii } from "../../../rust/highway.ts";
import { saturatingAddU32, saturatingMulU32 } from "../../../rust/integers.ts";
import { allFrom, lastPositionFrom, positionFrom } from "../../../rust/lists.ts";
import { loadedAll } from "../../../rust/pointers.ts";
import { lenUtf8Char } from "../../../rust/rare.ts";
import { only, partitionPoint, pinned } from "../../../rust/vec.ts";
import { ch, latin1, letters, load16, subarray } from "dough";
import { DecodedUtf8Kind, OF_TEXT_TABLE, OfI32, ThrownToUTF16Error, decodeWtf8RuneT, elementLengthUtf8IntoUtf16 } from "../../ahead.ts";
import { ExternalShared } from "../external-shared.ts";
import { formatLatin1, formatUtf16Type, hex2Upper, hex4Upper, hexByteLower, hexDigitValueU32, rawFmt, s } from "../fmt.ts";
import {
  elementLengthUtf16IntoUtf8,
  encodeSurrogatePair,
  encodeWtf8Rune,
  isAllAscii,
  toUtf8Alloc,
  toUtf8FromLatin1,
  wtf8ByteSequenceLengthWithInvalid,
} from "../index.ts";
import {
  isIdentifierPart as stringIdentifierIsIdentifierPart,
  isIdentifierStart as stringIdentifierIsIdentifierStart,
} from "./identifier.ts";
import {
  Encoding,
  UNICODE_REPLACEMENT,
  decodeUtf8Alloc,
  eqlComptimeUtf16,
  indexOfAny,
  indexOfCharUsize,
  indexOfNeedsEscapeForJavaScriptString,
  isUnicodeSpaceSeparator,
} from "./immutable.ts";
import type { MutableString } from "./mutable-string.ts";
import { wtfStringImplStructToUtf8, wtfStringImplStructUtf8ByteLength } from "./wtf.ts";
import { ownWriteAllBytes } from "../../common/traits.ts";
import type { WTFStringImplStruct } from "../../model/alloc.ts";
import { Display } from "../../model/core/fmt.ts";
import { Utf8Chunks } from "../../model/core/str/lossy.ts";
import {
  BunString__createSubstringSharingImpl,
  ENCODED_SLICE_EMPTY,
  EncodedSlice,
  cloneLatin1,
  cloneUtf16,
  cloneUtf8,
  createExternalGloballyAllocatedLatin1,
  createExternalGloballyAllocatedUtf16,
  maxLength,
  tryCreateAtom,
} from "../../model/core/string.ts";
import { fromLatin1 } from "../../simdutf-sys/simdutf.ts";

export class StringStringAsDisplay extends Display {
  constructor(readonly it: CoreString) {
    super();
  }

  fmt(a: Formatter): true | null {
    return this.it.fmt2(a);
  }
}

/** Discriminant for `String`'s representation. */
export const enum Tag {
  /**
   * No string: moved out, never set, or refused by a constructor (over
   * `String.maxLength`, invalid input). Reaches JS as `ERR_STRING_TOO_LONG`.
   */
  Dead,
  WTFStringImpl,
  EncodedSlice,
  StaticEncodedSlice,
  Empty,
  /**
   * No string: a constructor could not allocate it. Reaches JS as
   * `ERR_MEMORY_ALLOCATION_FAILED`. `String.isDead` covers this tag too.
   */
  OutOfMemory,
}

/** C-layout untagged union over `String`'s payload representations. */
export class StringImpl implements Value {
  constructor(
    readonly encoded: EncodedSlice,
    public wtfStringImpl: Pinned<WTFStringImplStruct> | null,
  ) {}
}

/**
 * Known as `BunString` in C++. Not a Rust `enum`: C++ mutates `tag` and
 * `value` independently across FFI.
 */
export class CoreString {
  constructor(
    public tag: Tag,
    public value: Pinned<StringImpl>,
  ) {}

  become(other: CoreString): void {
    this.tag = other.tag;
    this.value = other.value;
  }

  swapWith(other: CoreString): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  moved(): CoreString {
    return new CoreString(this.tag, this.value);
  }

  static EMPTY(): CoreString {
    return new CoreString(Tag.Empty, new StringImpl(ENCODED_SLICE_EMPTY, null));
  }

  static DEAD(): CoreString {
    return new CoreString(Tag.Dead, new StringImpl(ENCODED_SLICE_EMPTY, null));
  }

  static OUTOFMEMORY(): CoreString {
    return new CoreString(Tag.OutOfMemory, new StringImpl(ENCODED_SLICE_EMPTY, null));
  }

  /** Wrap `slice` under `tag`, erasing its lifetime. Only for `static_` and for `StringView` and `StringOrView`, which keep the lifetime. */
  static wrap(tag: Tag, slice: EncodedSlice): CoreString {
    "use inline";
    return new CoreString(tag, new StringImpl(slice.detachLifetime(), null));
  }

  /** The active `EncodedSlice` variant; callers branch on `this.tag` first. */
  encoded(): EncodedSlice {
    return this.value.encoded;
  }

  /**
   * Borrow the live `WTF::StringImpl`. Every caller branches on
   * `self.tag == WTFStringImpl` first; centralising the union read +
   * pointer deref here removes ~25 per-site `unsafe` blocks.
   */
  asWtf(): Pinned<WTFStringImplStruct> {
    return this.value.wtfStringImpl!;
  }

  /**
   * `'static` ASCII slice (no encoding tag, no scan); `toUtf8`/`intoUtf8`
   * borrow the bytes directly. Generic over `str`/`[u8]` so call sites may
   * pass either `"lit"` or `b"lit"`.
   */
  static staticString(s: string): CoreString {
    "use inline";
    return CoreString.wrap(Tag.StaticEncodedSlice, EncodedSlice.latin1(bytesOf(s)));
  }

  /**
   * `'static` ASCII slice (no encoding tag, no scan); `toUtf8`/`intoUtf8`
   * borrow the bytes directly. Generic over `str`/`[u8]` so call sites may
   * pass either `"lit"` or `b"lit"`.
   */
  static static(s: Bytes): CoreString {
    return CoreString.wrap(Tag.StaticEncodedSlice, EncodedSlice.latin1(s));
  }

  /**
   * `cloneUtf8(other)`, unless `other` is byte-equal to `self`, in which
   * case another ref to `self`.
   */
  createIfDifferent(other: Bytes): CoreString {
    "use inline";
    if (this.eqlUtf8(other)) return this.clone();
    return cloneUtf8(other);
  }

  /**
   * Atomized strings are interned in a thread-local table; falls back to a
   * regular WTF copy if atomization fails. Cannot be used cross-thread.
   */
  static createAtomIfPossible(bytes: Bytes): CoreString {
    if (bytes.length === 0) return CoreString.EMPTY();
    if (bytes.length < 64) {
      const atom = tryCreateAtom(bytes);
      if (atom !== null) return atom;
    }
    return cloneUtf8(bytes);
  }

  /**
   * Formats `args` into a WTF-backed string; an argument-free ASCII
   * literal is returned as `static_` without copying.
   */
  static createFormat(args: string): CoreString {
    if (args !== null) {
      if (isAscii(bytesOf(args))) return CoreString.staticString(args);
      return cloneUtf8(bytesOf(args));
    }
    let buf: string = "";
    buf += args;
    return cloneUtf8(bytesOf(buf));
  }

  /**
   * UTF-8 `bytes` → external WTF-backed string: adopts the allocation as
   * Latin-1 when all-ASCII, otherwise adopts a transcode of it.
   * `DEAD` when longer than `maxLength`, `OUT_OF_MEMORY` when the
   * transcode could not allocate.
   */
  static fromOwnedUtf8(bytes: Pinned<Buf>): CoreString {
    const result = caught(() => decodeUtf8Alloc(bytes.bytes(), false), ThrownToUTF16Error);
    if (!(result instanceof ThrownToUTF16Error) && result.kind === DecodedUtf8Kind.Ascii)
      return createExternalGloballyAllocatedLatin1(bytes);
    if (!(result instanceof ThrownToUTF16Error) && result.kind === DecodedUtf8Kind.Latin1) {
      const latin12 = result.value;
      return createExternalGloballyAllocatedLatin1(latin12);
    }
    if (!(result instanceof ThrownToUTF16Error) && result.kind === DecodedUtf8Kind.Utf16) {
      const utf16 = result.value;
      return createExternalGloballyAllocatedUtf16(utf16);
    }
    return CoreString.utf16TranscodeFailure(bytes.bytes());
  }

  /**
   * A UTF-8 → UTF-16 transcode of `utf8` whose output could not be
   * allocated: `DEAD` when the result could not have fit in a string anyway,
   * `OUT_OF_MEMORY` otherwise.
   */
  static utf16TranscodeFailure(utf82: Bytes): CoreString {
    "use inline";
    if (CoreString.utf16TranscodeTooLong(utf82)) return CoreString.DEAD();
    return CoreString.OUTOFMEMORY();
  }

  /**
   * Whether the UTF-16 form of `utf8` would be longer than
   * `maxLength`.
   */
  static utf16TranscodeTooLong(utf82: Bytes): boolean {
    "use inline";
    // UTF-16 never has more units than UTF-8 has bytes.
    return utf82.length > maxLength() && elementLengthUtf8IntoUtf16(utf82) > maxLength();
  }

  /**
   * Clone an OS-native path slice into a WTF-backed string (UTF-8 on
   * POSIX, UTF-16 on Windows).
   */
  static createFromOsPath(osPath: Bytes): CoreString {
    return cloneUtf8(osPath);
  }

  /**
   * `WTF::adoptRef` — wrap a raw `*mut WTFStringImplStruct`, **adopting**
   * an existing +1 ref (no inc). Inverse of `leakWtfImpl`. Null → `EMPTY`.
   */
  static adoptWtfImpl(wtf: Pinned<WTFStringImplStruct> | null): CoreString {
    "use inline";
    if (wtf === null) return CoreString.EMPTY();
    return new CoreString(
      Tag.WTFStringImpl,
      new StringImpl(new EncodedSlice(/* bytes */ NOTHING, /* units */ null, /* isUtf8 */ false, /* len */ 0), wtf),
    );
  }

  /**
   * Extract the raw `*mut WTFStringImplStruct`
   * from a WTF-backed string, transferring ownership of the +1 ref to the caller. Returns
   * null for non-WTF tags.
   */
  leakWtfImpl(): Pinned<WTFStringImplStruct> | null {
    "use inline";
    if (this.tag === Tag.WTFStringImpl) return this.value.wtfStringImpl;
    return null;
  }

  /** The `WTF::StringImpl` of a WTF-backed string, with this string's ref on it. */
  intoWtf(): ExternalShared<Pinned<WTFStringImplStruct>> | null {
    "use inline";
    const wtf = this.leakWtfImpl();
    return wtf !== null ? ExternalShared.adopt<Pinned<WTFStringImplStruct>>(wtf) : null;
  }

  ref(): void {
    "use inline";
    if (this.tag === Tag.WTFStringImpl) this.asWtf();
  }

  getLength(): usize {
    "use inline";
    switch (this.tag) {
      case Tag.WTFStringImpl:
        return this.asWtf().getLength();
      case Tag.EncodedSlice:
      case Tag.StaticEncodedSlice:
        return this.encoded().len;
      default:
        return 0;
    }
  }

  isEmpty(): boolean {
    "use inline";
    return this.tag === Tag.Empty || this.getLength() === 0;
  }

  isUtf16(): boolean {
    const tag = this.tag;
    if (tag === Tag.WTFStringImpl) return !this.asWtf().is8bit();
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) return this.encoded().is16bit();
    return false;
  }

  isUtf8(): boolean {
    "use inline";
    const tag = this.tag;
    return (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) && this.encoded().isUtf8;
  }

  is8bit(): boolean {
    const tag = this.tag;
    if (tag === Tag.WTFStringImpl) return this.asWtf().is8bit();
    if (tag === Tag.EncodedSlice) return !this.encoded().is16bit();
    return true;
  }

  /** Raw byte view (Latin-1 or UTF-16 bytes — NOT necessarily UTF-8). */
  byteSlice(): Bytes {
    const tag = this.tag;
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) return this.encoded().byteSlice();
    if (tag === Tag.WTFStringImpl) return this.asWtf().byteSlice();
    return OF_TEXT_TABLE;
  }

  /** Latin-1 byte view; debug-asserts `is8bit()`. */
  latin1(): Bytes {
    const tag = this.tag;
    if (tag === Tag.WTFStringImpl) return this.asWtf().bytes;
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) return this.encoded().bytes;
    return OF_TEXT_TABLE;
  }

  utf16(): Lasting<u16[]> {
    const tag = this.tag;
    if (tag === Tag.WTFStringImpl) return this.asWtf().utf16Slice();
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) return this.encoded().utf16Slice();
    return [];
  }

  /**
   * Clamp to `len` code units. Borrows `self`'s storage; for
   * `WTFStringImpl` longer than `len` this is an `EncodedSlice` view into
   * the impl's buffer.
   */
  trunc(len: usize): CoreString {
    if (this.getLength() <= len) return newStringView(this);
    return stringViewFromEncoded(this.toEncodedSlice().trunc(len));
  }

  /** Borrowed slice from `startIndex` to end. */
  substring(startIndex: usize): CoreString {
    const len = this.getLength();
    return this.substringWithLen(Math.min(startIndex, len), len);
  }

  /** Borrowed slice of `startIndex..endIndex`. */
  substringWithLen(startIndex: usize, endIndex: usize): CoreString {
    const tag = this.tag;
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice)
      return stringViewFromEncoded(this.encoded().substringWithLen(startIndex, endIndex));
    if (tag === Tag.WTFStringImpl) {
      const w = this.asWtf();
      if (w.is8bit()) return stringViewFromEncoded(EncodedSlice.latin1(w.bytes.subarray(startIndex, endIndex)));
      return stringViewFromEncoded(EncodedSlice.utf16(subarray(w.utf16Slice(), startIndex, endIndex)));
    }
    return newStringView(this);
  }

  /** Owned slice of the code units `range`. It holds a ref on the storage of `self` unless a copy is smaller. */
  sharedSubstring(range: [usize, usize]): CoreString {
    if (Math.max(range[1] - range[0], 0) === this.getLength()) return this.clone();
    if (this.tag === Tag.WTFStringImpl && range[0] < range[1])
      return BunString__createSubstringSharingImpl(this, range[0], Math.max(range[1] - range[0], 0));
    return this.substringWithLen(range[0], range[1]).clone();
  }

  /**
   * UTF-8 bytes of `self`: borrowed when already UTF-8 (incl. 8-bit
   * all-ASCII), otherwise a transcoded copy. Never takes a ref.
   */
  toUtf8(): Utf8Bytes {
    switch (this.tag) {
      case Tag.WTFStringImpl:
        return wtfStringImplStructToUtf8(this.asWtf());
      case Tag.EncodedSlice:
        return encodedSliceToUtf8(this.encoded());
      case Tag.StaticEncodedSlice:
        return { kind: Utf8BytesKind.Borrowed, value: this.staticBytes() };
      default:
        return UTF8_BYTES_EMPTY();
    }
  }

  /**
   * Consuming `toUtf8` for storing the result: moves `self`'s ref into
   * `Shared` (8-bit all-ASCII WTF), transcodes, or copies a borrowed
   * `EncodedSlice` so the result never depends on `self`'s backing.
   *
   * [`toUtf8`]: Self::to_utf8
   */
  intoUtf8(): Utf8Bytes {
    switch (this.tag) {
      case Tag.WTFStringImpl: {
        const wtf = this.asWtf();
        if (!wtf.is8bit()) return { kind: Utf8BytesKind.Owned, value: toUtf8Alloc(wtf.utf16Slice()) };
        const utf82 = toUtf8FromLatin1(wtf.bytes);
        if (utf82 !== null) return { kind: Utf8BytesKind.Owned, value: utf82 };
        return { kind: Utf8BytesKind.Shared, value: this };
      }
      case Tag.EncodedSlice:
        return utf8BytesIntoOwned(encodedSliceToUtf8(this.encoded()));
      case Tag.StaticEncodedSlice:
        return { kind: Utf8BytesKind.Borrowed, value: this.staticBytes() };
      default:
        return UTF8_BYTES_EMPTY();
    }
  }

  /** `String.static_` stores an ASCII `'static` literal with no encoding tag. */
  staticBytes(): Bytes {
    return this.value.encoded.bytes;
  }

  /**
   * Returns `Some(utf8Bytes)` only if this is already valid UTF-8 with no
   * transcoding needed.
   */
  asUtf8(): Bytes | null {
    const tag = this.tag;
    if (tag === Tag.WTFStringImpl) {
      const w = this.asWtf();
      if (w.is8bit() && isAllAscii(w.bytes)) return w.bytes;
      return null;
    }
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) {
      const encoded = this.encoded();
      if (encoded.is16bit()) return null;
      if (encoded.isUtf8) return encoded.bytes;
      if (isAllAscii(encoded.bytes)) return encoded.bytes;
      return null;
    }
    return NOTHING;
  }

  toOwnedSlice(): Buf {
    return utf8BytesIntoVec(this.toUtf8());
  }

  eqlUtf8(other: Bytes): boolean {
    return isSame(utf8BytesSlice(this.toUtf8()), other);
  }

  /**
   * Equality against ASCII bytes. Dispatches on encoding so only
   * `ascii.len()` units are touched; never scans or transcodes `self`.
   */
  eqAscii(ascii: Bytes): boolean {
    return encodedSliceEqAscii(this.toEncodedSlice(), ascii);
  }

  /**
   * ASCII prefix check. Dispatches on encoding so only `ascii.len()`
   * units are touched; never scans or transcodes `self`.
   */
  startsWithAscii(ascii: Bytes): boolean {
    return encodedSliceStartsWithAscii(this.toEncodedSlice(), ascii);
  }

  /** True when `self` holds no string: `Tag.Dead` or `Tag.OutOfMemory`. */
  isDead(): boolean {
    "use inline";
    const tag = this.tag;
    if (tag === Tag.Dead || tag === Tag.OutOfMemory) return true;
    return false;
  }

  /** Borrow as an `EncodedSlice` (any tag; no ref taken). */
  toEncodedSlice(): EncodedSlice {
    const tag = this.tag;
    if (tag === Tag.EncodedSlice || tag === Tag.StaticEncodedSlice) return this.encoded();
    if (tag === Tag.WTFStringImpl) {
      const w = this.asWtf();
      if (w.is8bit()) return EncodedSlice.latin1(w.bytes);
      return EncodedSlice.utf16(w.utf16Slice());
    }
    return ENCODED_SLICE_EMPTY;
  }

  /** Encoding-aware equality. */
  eql(other: CoreString): boolean {
    "use inline";
    return encodedSliceEql(this.toEncodedSlice(), other.toEncodedSlice());
  }

  /** Exact number of UTF-8 bytes needed to encode `self`. */
  utf8ByteLength(): usize {
    switch (this.tag) {
      case Tag.WTFStringImpl:
        return wtfStringImplStructUtf8ByteLength(this.asWtf());
      case Tag.EncodedSlice:
      case Tag.StaticEncodedSlice:
        return encodedSliceUtf8ByteLength(this.encoded());
      default:
        return 0;
    }
  }

  /** Consume `self` into a `Utf8WithString`. */
  intoUtf8WithString(): Pinned<Utf8WithString> {
    "use inline";
    const utf8 = this.toUtf8();
    const utf82 = utf8.kind === Utf8BytesKind.Owned ? utf8.value : null;
    return new Utf8WithString(utf82, this);
  }

  /**
   * `intoUtf8WithString` then `Utf8WithString.makeThreadIsolated`.
   *
   * [`intoUtf8WithString`]: Self::into_utf8_with_string
   */
  intoUtf8WithStringThreadIsolated(): Pinned<Utf8WithString> {
    const out = this.intoUtf8WithString();
    out.makeThreadIsolated();
    return out;
  }

  /**
   * Code unit at `index`, widened to `u16` regardless of encoding. Caller
   * must ensure `index < this.length()`.
   */
  charAt(index: usize): u16 {
    return encodedSliceCharAt(this.toEncodedSlice(), index);
  }

  indexOfAsciiChar(chr: u8): usize | null {
    "use inline";
    if (this.isUtf16()) {
      const all = this.utf16();
      return positionFrom(0, all.length, i => all[i] === chr);
    }
    return indexOfCharUsize(this.byteSlice(), chr);
  }

  static default(): CoreString {
    return CoreString.EMPTY();
  }

  /** +1 on the same `WTF::StringImpl`; a copy of the bytes a `StringView` or `StringOrView` borrows. */
  clone(): CoreString {
    "use inline";
    if (this.tag === Tag.EncodedSlice) return encodedSliceToOwnedString(this.encoded());
    this.ref();
    return new CoreString(this.tag, this.value);
  }

  /**
   * UTF-8 bytes of the viewed storage; borrows for ASCII/UTF-8, allocates
   * otherwise. Tied to `'a` (the owner), not to this view.
   */
  toUtf82(): Utf8Bytes {
    "use inline";
    const utf82 = this.toUtf8();
    return utf82;
  }

  fmt(f: Formatter): true | null {
    return this.fmt2(f);
  }

  static from(owned: CoreString): CoreString {
    return owned;
  }

  fmt2(f: Formatter): true | null {
    f.add(asUtf8(utf8BytesSlice(this.toUtf8())));
    return true;
  }
}

function strictmodereservedwordremapContainsKey(key: Bytes): boolean {
  return strictmodereservedwordremapGet(key) !== null;
}

function strictmodereservedwordremapGet(key: Bytes): Bytes | null {
  switch (key.length) {
    case 3:
      if (isText(key, "let")) return letters("_let");
      return null;
    case 5:
      if (isText(key, "yield")) return letters("_yield");
      return null;
    case 6:
      if (isText(key, "public")) return letters("_public");
      if (isText(key, "static")) return letters("_static");
      return null;
    case 7:
      if (isText(key, "package")) return letters("_package");
      if (isText(key, "private")) return letters("_private");
      return null;
    case 9:
      if (isText(key, "interface")) return letters("_interface");
      if (isText(key, "protected")) return letters("_protected");
      return null;
    case 10:
      if (isText(key, "implements")) return letters("_implements");
      return null;
    default:
      return null;
  }
}

export function STRING_VIEW_EMPTY(): CoreString {
  return CoreString.EMPTY();
}

export function newStringView(s: CoreString): CoreString {
  return new CoreString(s.tag, s.value);
}

/** Borrow `bytes` (no copy); scans and tags UTF-8 if any byte is non-ASCII. */
export function stringViewFromBytes(bytes: Bytes): CoreString {
  "use inline";
  return stringViewFromEncoded(encodedSliceFromBytes(bytes));
}

/** Borrow `bytes` as UTF-8 (no copy, no scan). */
export function stringViewBorrowUtf8(bytes: Bytes): CoreString {
  return stringViewFromEncoded(EncodedSlice.utf8(bytes));
}

/** Borrow `bytes` as ASCII/Latin-1 (no copy, no scan). */
export function stringViewAscii(bytes: Bytes): CoreString {
  return stringViewFromEncoded(EncodedSlice.latin1(bytes));
}

/** `'static` ASCII/Latin-1 literal (no scan). */
export function stringViewStatic(s: string): CoreString {
  return CoreString.staticString(s);
}

export function stringViewFromEncoded(encoded: EncodedSlice): CoreString {
  return CoreString.wrap(Tag.EncodedSlice, encoded);
}

export function STRING_OR_VIEW_EMPTY(): CoreString {
  return CoreString.EMPTY();
}

/** Borrow `bytes` (no copy); scans and tags UTF-8 if any byte is non-ASCII. */
export function stringOrViewFromBytes(bytes: Bytes): CoreString {
  "use inline";
  return CoreString.wrap(Tag.EncodedSlice, encodedSliceFromBytes(bytes));
}

export function encodedSliceFmt(self: EncodedSlice, f: Formatter): true | null {
  if (self.isUtf8) {
    f.add(formatted(f => rawFmt(self.bytes, f)));
    return true;
  }
  if (self.is16bit()) return formatUtf16Type(self.utf16Slice(), f);
  return formatLatin1(self.bytes, f);
}

export function encodedSliceIsEmpty(self: EncodedSlice): boolean {
  return self.len === 0;
}

/**
 * Borrow `slice`; if it contains any non-ASCII byte, sets the UTF-8
 * ptr-tag.
 */
export function encodedSliceFromBytes(slice: Bytes): EncodedSlice {
  "use inline";
  if (!isAllAscii(slice)) return EncodedSlice.utf8(slice);
  return EncodedSlice.latin1(slice);
}

/** Exact UTF-8 byte length needed to encode this string. */
function encodedSliceUtf8ByteLength(self: EncodedSlice): usize {
  if (self.isUtf8) return self.len;
  if (self.is16bit()) return elementLengthUtf16IntoUtf8(self.utf16Slice());
  return fromLatin1(self.bytes);
}

/**
 * First index whose code unit matches any byte in `chars`. The 16-bit
 * branch narrows each unit to the Latin-1 range before comparing.
 */
export function encodedSliceIndexOfAny(self: EncodedSlice, chars: Bytes): usize | null {
  if (self.is16bit()) {
    const all = self.utf16Slice();
    let found: usize | null = null;
    let count = 0;
    for (const item of all) {
      if (item < 0x100 && indexOfChar(chars, item & 255) !== null) {
        found = count;
        break;
      }
      count++;
    }
    return found;
  }
  return indexOfAny(self.bytes, chars);
}

/**
 * Code unit at `i`, widened to `u16` regardless of encoding. Caller must
 * ensure `i < this.len`.
 */
export function encodedSliceCharAt(self: EncodedSlice, i: usize): u16 {
  "use inline";
  if (self.is16bit()) return self.utf16Slice()[i];
  return self.bytes[i];
}

/** Encoding-aware equality against ASCII bytes. */
export function encodedSliceEqAscii(self: EncodedSlice, ascii: Bytes): boolean {
  if (self.is16bit()) return eqlComptimeUtf16(self.utf16Slice(), ascii);
  return isSame(self.bytes, ascii);
}

/** Encoding-aware ASCII prefix check. */
export function encodedSliceStartsWithAscii(self: EncodedSlice, ascii: Bytes): boolean {
  if (self.is16bit()) {
    const s = self.utf16Slice();
    if (s.length < ascii.length) return false;
    const count = Math.min(s.length, ascii.length);
    return allFrom(0, count, i => s[i] === ascii[i]);
  }
  return startsWith(self.bytes, ascii);
}

/** Encoding-aware equality. */
function encodedSliceEql(self: EncodedSlice, other: EncodedSlice): boolean {
  if (self.len === 0 || other.len === 0) return self.len === other.len;
  const l16 = self.is16bit();
  const r16 = other.is16bit();
  if (l16 && r16) return areSameUnits(self.utf16Slice(), other.utf16Slice());
  if (!l16 && !r16) return isSame(self.bytes, other.bytes);
  // Mixed encoding — go through the UTF-8 view.
  return isSame(utf8BytesSlice(encodedSliceToUtf8(self)), utf8BytesSlice(encodedSliceToUtf8(other)));
}

export function encodedSliceSubstring(self: EncodedSlice, startIndex: usize): EncodedSlice {
  "use inline";
  return self.substringWithLen(Math.min(startIndex, self.len), self.len);
}

/**
 * Borrowed-or-owned UTF-8: borrows when UTF-8-tagged or all-ASCII 8-bit,
 * transcodes UTF-16 and Latin-1 with high bytes.
 */
export function encodedSliceToUtf8(self: EncodedSlice): Utf8Bytes {
  "use inline";
  if (self.len === 0) return UTF8_BYTES_EMPTY();
  if (self.is16bit()) return { kind: Utf8BytesKind.Owned, value: toUtf8Alloc(self.utf16Slice()) };
  const bytes = self.bytes;
  if (!self.isUtf8) {
    // Non-UTF-8 = Latin-1; transcode if any byte ≥ 0x80.
    const v = toUtf8FromLatin1(bytes);
    if (v !== null) return { kind: Utf8BytesKind.Owned, value: v };
  }
  return { kind: Utf8BytesKind.Borrowed, value: bytes };
}

/** Allocate a fresh UTF-8 `Vec<u8>` regardless of the source encoding. */
export function encodedSliceToOwnedSlice(self: EncodedSlice): Buf {
  return utf8BytesIntoVec(encodedSliceToUtf8(self));
}

/** Copies the bytes into a fresh `WTF::StringImpl`. */
function encodedSliceToOwnedString(self: EncodedSlice): CoreString {
  if (self.is16bit()) return cloneUtf16(self.utf16Slice());
  if (self.isUtf8) return cloneUtf8(self.bytes);
  return cloneLatin1(self.bytes);
}

/**
 * UTF-8 bytes derived from a string: borrowed when the source is already
 * UTF-8 (incl. 8-bit all-ASCII), otherwise a transcoded copy, or a view kept
 * alive by the WTF-backed `String` it holds.
 */
export const enum Utf8BytesKind {
  Borrowed,
  Owned,
  /** 8-bit all-ASCII `Tag.WTFStringImpl` string; the bytes are its buffer. */
  Shared,
}
export type Utf8Bytes =
  | { readonly kind: Utf8BytesKind.Borrowed; readonly value: Bytes }
  | { readonly kind: Utf8BytesKind.Owned; readonly value: Pinned<Buf> }
  | { readonly kind: Utf8BytesKind.Shared; readonly value: CoreString };

export function UTF8_BYTES_EMPTY(): Utf8Bytes {
  return { kind: Utf8BytesKind.Borrowed, value: NOTHING };
}

/**
 * Detach from any `'a` borrow: `Borrowed` is copied; `Owned`/`Shared`
 * pass through.
 */
function utf8BytesIntoOwned(self: Utf8Bytes): Utf8Bytes {
  "use inline";
  switch (self.kind) {
    case Utf8BytesKind.Borrowed:
      return { kind: Utf8BytesKind.Owned, value: pinned(Buf.of(self.value)) };
    case Utf8BytesKind.Owned:
      return { kind: Utf8BytesKind.Owned, value: self.value };
    case Utf8BytesKind.Shared:
      return { kind: Utf8BytesKind.Shared, value: self.value };
  }
}

export function utf8BytesSlice(self: Utf8Bytes): Bytes {
  "use inline";
  switch (self.kind) {
    case Utf8BytesKind.Borrowed:
      return self.value;
    case Utf8BytesKind.Owned:
      return self.value.bytes();
    case Utf8BytesKind.Shared:
      return self.value.asWtf().bytes;
  }
}

/**
 * Consume into an owned `Vec<u8>` — moves out the buffer if `Owned`,
 * allocates a copy otherwise.
 */
export function utf8BytesIntoVec(self: Utf8Bytes): Buf {
  if (self.kind === Utf8BytesKind.Owned) return self.value.moved();
  return Buf.of(utf8BytesSlice(self));
}

export function utf8BytesAsRef(self: Utf8Bytes): Bytes {
  "use inline";
  return utf8BytesSlice(self);
}

/**
 * A UTF-8 view of `string`: `utf8` holds a transcoded copy when
 * `string` is not already UTF-8 (or when there is no `string`);
 * otherwise the bytes are read from `string` on demand.
 */
export class Utf8WithString implements Value {
  constructor(
    public utf8: Pinned<Buf> | null,
    public string_: CoreString,
  ) {}

  /**
   * True iff the UTF-8 bytes are read straight out of a WTF-backed
   * `string` (no transcoded copy).
   */
  isShared(this: Pinned<Utf8WithString>): boolean {
    "use inline";
    return this.utf8 === null && this.string_.tag === Tag.WTFStringImpl;
  }

  /** The UTF-8 bytes. */
  slice(this: Pinned<Utf8WithString>): Bytes {
    "use inline";
    const utf82 = this.utf8;
    if (utf82 !== null) return utf82.bytes();
    switch (this.string_.tag) {
      case Tag.WTFStringImpl:
        return this.string_.asWtf().bytes;
      case Tag.EncodedSlice:
      case Tag.StaticEncodedSlice:
        return this.string_.encoded().bytes;
      default:
        return NOTHING;
    }
  }

  /**
   * Detach the UTF-8 bytes for storing: moves the transcoded copy out, or
   * moves `string`'s ref into a `Shared` slice.
   */
  intoUtf8(this: Pinned<Utf8WithString>): Utf8Bytes {
    "use inline";
    const utf82 = this.utf8;
    if (utf82 !== null) return { kind: Utf8BytesKind.Owned, value: utf82 };
    return this.string_.intoUtf8();
  }

  /**
   * For handing the value to one work-pool job that is dropped back on
   * the JS thread: keep a WTF-backed `string` only when it backs the bytes
   * and is not an atom/symbol, otherwise own the bytes and drop it.
   */
  makeThreadIsolated(this: Pinned<Utf8WithString>): void {
    "use inline";
    if (this.string_.tag !== Tag.WTFStringImpl) return;
    if (this.utf8 === null) {
      this.string_.asWtf();
      // The job only reads the bytes and the deref happens on the JS thread, so a plain/substring impl may stay.
      return;
    }
    this.string_.become(CoreString.EMPTY());
  }
}

export function isIdentifierStart(c: u32): boolean {
  return stringIdentifierIsIdentifierStart(c | 0);
}

export function isIdentifierContinue(c: u32): boolean {
  return stringIdentifierIsIdentifierPart(c | 0);
}

export function isIdentifierPart(c: u32): boolean {
  return isIdentifierContinue(c);
}

/**
 * `peekUnicodeEscape`: the code point that the escape at `at`, a backslash, decodes to, and its
 * length in bytes.
 */
export function peekUnicodeEscape(contents: Bytes, at: usize): [i32, usize] | null {
  "use cold";
  const t = contents.subarray(at);
  if (!(1 < t.length && t[1] === ch("u"))) return null;
  const value = (digits: Bytes): u32 => {
    let sum: u32 = 0;
    for (const digit of digits) sum = saturatingAddU32(saturatingMulU32(sum, 16), hexDigitValueU32(digit) ?? 0);
    return sum;
  };
  if (2 < t.length && t[2] === ch("{")) {
    let count = 0;
    for (let i = 3; i < t.length; i++) {
      if (!isAsciiHexDigit(t[i])) break;
      count++;
    }
    if (count === 0) return null;
    const at = 3 + count;
    if (!(at < t.length && t[at] === ch("}"))) return null;
    const v = value(t.subarray(3, 3 + count));
    return v <= 0x10ffff ? [v | 0, count + 4] : null;
  }
  if (!(2 <= 6 && 6 <= t.length)) return null;
  const d = t.subarray(2, 6);
  return d.every(x => isAsciiHexDigit(x)) ? [value(d) | 0, 6] : null;
}

export function isWhitespace(codepoint: i32): boolean {
  // ECMAScript `WhiteSpace`: TAB VT FF SP ZWNBSP + Unicode Zs.
  let holds: boolean;
  switch (codepoint) {
    case 9:
    case 11:
    case 12:
    case 32:
    case 65279:
      holds = true;
      break;
    default:
      holds = false;
  }
  return holds || isUnicodeSpaceSeparator(codepoint >>> 0);
}

/** `IsWhiteSpaceSingleLine`: accepts two more code points than ECMAScript's WhiteSpace. */
export function isWhiteSpaceSingleLine(codepoint: i32): boolean {
  "use inline";
  return isWhitespace(codepoint) || codepoint === 133 || codepoint === 8203;
}

/** `IsWhiteSpaceLike`: that, or a line break. */
export function isWhiteSpaceLike(codepoint: i32): boolean {
  "use inline";
  return isWhiteSpaceSingleLine(codepoint) || codepoint === 10 || codepoint === 13 || codepoint === 8232 || codepoint === 8233;
}

/**
 * `charAndSize`: the character at `at` and its length in bytes, 0 at the end. As in
 * `utf8.DecodeRuneInString`, a byte that starts no valid UTF-8 sequence is U+FFFD
 * (`utf8.RuneError`) with the length 1.
 */
export function charAndSize(text: Bytes, at: usize): [i32, usize] {
  if (at >= text.length) return [-1, 0];
  if (at < text.length) {
    const first = text[at];
    if (first < 128) return [first, 1];
  }
  const sequence = text.subarray(at, Math.min(text.length, at + 4));
  const utf8Chunks = new Utf8Chunks(sequence).next();
  const valid = utf8Chunks !== null ? latin1(utf8Chunks.valid) : "";
  let c: u32 | null = null;
  for (let next: usize = 0; next < valid.length;) {
    const char = charIn(valid, next);
    next = next + char[1];
    c = char[0];
    break;
  }
  if (c !== null) return [c | 0, lenUtf8Char(c)];
  return [UNICODE_REPLACEMENT, 1];
}

/** `DecodeLastRuneInString`, and the offset where that character starts. */
export function lastChar(text: Bytes): [i32, usize] {
  const start = lastPositionFrom(0, text.length, i => (text[i] & 192) !== 128) ?? 0;
  const [c, size]: [i32, usize] = charAndSize(text, start);
  if (start + size === text.length) return [c, start];
  return [UNICODE_REPLACEMENT, text.length - 1];
}

/** End of the run of characters starting at `at` for which `is` returns true. */
export function endOfRun(text: Bytes, at: usize, is: (a: i32) => boolean): usize {
  "use inline";
  for (;;) {
    const andSize = charAndSize(text, at);
    if (andSize[1] >= 1) {
      const [c, size] = andSize;
      if (is(c)) {
        at += size;
        continue;
      }
    }
    return at;
  }
}

/** `IsLineBreak` of the first character of `text`. */
export function startsWithLineBreak(text: Bytes): boolean {
  "use inline";
  return (
    (text.length > 0 && (text[0] === 10 || text[0] === 13)) || startsWithText(text, "\xe2\x80\xa8") || startsWithText(text, "\xe2\x80\xa9")
  );
}

/**
 * TypeScript's `IsIdentifierPart`. Its table has U+30FB and U+FF65, which are ID_Continue
 * since Unicode 15.1 and which `isIdentifierPart` leaves out on purpose
 * (`ID_Continue_mistake` in misctools/gen-unicode-table.ts).
 */
export function isTypeScriptIdentifierPart(c: i32): boolean {
  "use inline";
  return isIdentifierPart(c >>> 0) || c === 12539 || c === 65381;
}

/**
 * What is ID_Start for acorn 8.19 (Unicode 17) and not yet for `isIdentifierStart` (Unicode
 * 15.1), in ranges that include their ends.
 */
const RECENT_ID_START: Lasting<[u32, u32][]> = [
  [1368, 1368],
  [1419, 1420],
  [2191, 2191],
  [3164, 3164],
  [3292, 3292],
  [7305, 7306],
  [8335, 8335],
  [8349, 8351],
  [42955, 42959],
  [42962, 42962],
  [42964, 42964],
  [42970, 42973],
  [42978, 42978],
  [42993, 42993],
  [43884, 43885],
  [67008, 67059],
  [67515, 67519],
  [67904, 67929],
  [68938, 68965],
  [68975, 68997],
  [69314, 69319],
  [69337, 69358],
  [70528, 70537],
  [70539, 70539],
  [70542, 70542],
  [70544, 70581],
  [70583, 70583],
  [70609, 70609],
  [70611, 70611],
  [72458, 72458],
  [72640, 72672],
  [73136, 73179],
  [73201, 73201],
  [74863, 74863],
  [74869, 74879],
  [75088, 75398],
  [78944, 82938],
  [90368, 90397],
  [93504, 93548],
  [93856, 93880],
  [93883, 93907],
  [94194, 94198],
  [0x187f8, 0x187ff],
  [0x18cd6, 0x18cda],
  [0x18cff, 0x18cff],
  [0x18d09, 0x18d20],
  [0x18d80, 0x18df2],
  [0x18e00, 0x19191],
  [0x191a0, 0x191d2],
  [0x1b123, 0x1b128],
  [0x1b168, 0x1b168],
  [0x1d6a6, 0x1d6a6],
  [0x1df1f, 0x1df24],
  [0x1df2b, 0x1df81],
  [0x1df90, 0x1df96],
  [0x1dfcd, 0x1dfff],
  [0x1e5d0, 0x1e5ed],
  [0x1e5f0, 0x1e5f0],
  [0x1e6c0, 0x1e6de],
  [0x1e6e0, 0x1e6e2],
  [0x1e6e4, 0x1e6e5],
  [0x1e6e7, 0x1e6ed],
  [0x1e6f0, 0x1e6f4],
  [0x1e6fe, 0x1e6ff],
  [0x2b73a, 0x2b73f],
  [0x2b81e, 0x2b81e],
  [0x2cea2, 0x2cead],
  [0x323b0, 0x33479],
  [0x3d000, 0x3fc3f],
];

/** The same for ID_Continue, without `RECENT_ID_START`. */
const RECENT_ID_CONTINUE: Lasting<[u32, u32][]> = [
  [1480, 1481],
  [2199, 2199],
  [2899, 2900],
  [6863, 6896],
  [68928, 68937],
  [68969, 68973],
  [69323, 69327],
  [69360, 69372],
  [70584, 70592],
  [70594, 70594],
  [70597, 70597],
  [70599, 70602],
  [70604, 70608],
  [70610, 70610],
  [70625, 70626],
  [71376, 71395],
  [72544, 72551],
  [72688, 72697],
  [73184, 73193],
  [73200, 73200],
  [73562, 73562],
  [90398, 90425],
  [93552, 93561],
  [0x1ccf0, 0x1ccf9],
  [0x1d127, 0x1d128],
  [0x1d250, 0x1d252],
  [0x1d25b, 0x1d25c],
  [0x1d25f, 0x1d25f],
  [0x1d280, 0x1d281],
  [0x1e5ee, 0x1e5ef],
  [0x1e5f1, 0x1e5fa],
  [0x1e6e3, 0x1e6e3],
  [0x1e6e6, 0x1e6e6],
  [0x1e6ee, 0x1e6ef],
  [0x1e6f5, 0x1e6f5],
];

function isInRanges(ranges: Lasting<[u32, u32][]>, c: u32): boolean {
  "use inline";
  const after = partitionPoint(ranges, 0, ranges.length, range => range[0] <= c);
  return after > 0 && c <= ranges[after - 1][1];
}

/** Whether only a parser that knows a Unicode version after 15.1 lets `c` start an identifier. */
export function isRecentIdentifierStart(c: i32): boolean {
  "use cold";
  return c >= 1368 && isInRanges(RECENT_ID_START, c >>> 0);
}

/** The same for a character that continues an identifier. */
export function isRecentIdentifierPart(c: i32): boolean {
  "use cold";
  return c >= 1368 && (isInRanges(RECENT_ID_START, c >>> 0) || isInRanges(RECENT_ID_CONTINUE, c >>> 0));
}

/**
 * `scanIdentifierParts`: the end of the identifier that continues at `at`. Of any identifier
 * that some parser has accepted.
 */
export function scanIdentifierParts(text: Bytes, at: usize): usize {
  const isPart = (c: i32): boolean => isTypeScriptIdentifierPart(c) || isRecentIdentifierPart(c);
  for (;;) {
    at = endOfRun(text, at, isPart);
    if (!(at < text.length && text[at] === ch("\\"))) return at;
    const unicodeEscape = peekUnicodeEscape(text, at);
    if (unicodeEscape !== null) {
      const [c, len] = unicodeEscape;
      if (isPart(c)) {
        at += len;
        continue;
      }
    }
    return at;
  }
}

/**
 * The 9 strict-mode reserved words as a plain array, for callers that
 * only need `.len()` / `.iter()`.
 */
export const STRICT_MODE_RESERVED_WORDS: Lasting<Bytes[]> = [
  letters("implements"),
  letters("interface"),
  letters("let"),
  letters("package"),
  letters("private"),
  letters("protected"),
  letters("public"),
  letters("static"),
  letters("yield"),
];

/** Hot-path strict-mode reserved-word membership check. */
export function isStrictModeReservedWord(s: Bytes): boolean {
  return strictmodereservedwordremapContainsKey(s);
}

/**
 * Underscore-prefixed replacement for a strict-mode reserved word
 * (`b"let"` → `b"_let"`); `null` for any other input.
 */
export function strictModeReservedWordRemap(s: Bytes): Bytes | null {
  return strictmodereservedwordremapGet(s);
}

/**
 * Process-wide WTF::StringImpl character-count cap, exported for C++ as
 * `Bun__stringSyntheticAllocationLimit`. The value lives here (not `bun_jsc`)
 * because `String.maxLength` / `create_external*` need it without an
 * upward dep; `VirtualMachine` writes it during init / via the
 * `setSyntheticAllocationLimitForTesting` hook.
 */
export const STRING_ALLOCATION_LIMIT: Lasting<usize[]> = only<usize>(0xffffffff);

export const FIRST_ASCII: u32 = 32;

export const LAST_ASCII: u32 = 126;

export const FIRST_HIGH_SURROGATE: u32 = 55296;

export const LAST_LOW_SURROGATE: u32 = 57343;

/**
 * Encode a BMP code unit (`c <= 0xFFFF`, including lone surrogates) as the
 * 6-byte sequence `\uHHHH` (uppercase hex). Caller feeds the result to its
 * own byte sink.
 */
export function bmpEscape(c: u32): Bytes {
  "use inline";
  const h = hex4Upper(c & 0xffff);
  return listed([ch("\\"), ch("u"), h[0], h[1], h[2], h[3]]);
}

/**
 * Encode a supplementary code point (`c > 0xFFFF`) as a 12-byte UTF-16
 * surrogate-pair `\uHHHH\uHHHH` escape (uppercase hex).
 */
export function surrogatePairEscape(c: u32): Bytes {
  const [lo, hi]: [u16, u16] = encodeSurrogatePair(c);
  const l = hex4Upper(lo);
  const h = hex4Upper(hi);
  return listed([ch("\\"), ch("u"), l[0], l[1], l[2], l[3], ch("\\"), ch("u"), h[0], h[1], h[2], h[3]]);
}

function canPrintWithoutEscape(c: i32, asciiOnly: boolean): boolean {
  "use inline";
  if (c <= LAST_ASCII) return c >= FIRST_ASCII && c !== 92 && c !== 34 && c !== 39 && c !== 96 && c !== 36;
  return !asciiOnly && c !== 65279 && c !== 8232 && c !== 8233 && (c < FIRST_HIGH_SURROGATE || c > LAST_LOW_SURROGATE);
}

const MALFORMED: i32 = -1;

/**
 * Same algorithm as `writePreQuotedString`, except malformed UTF-8 becomes U+FFFD.
 * PERF: (quote_char, ascii_only, json, encoding) are runtime params —
 * profile if it shows up on a hot path.
 */
export function writePreQuotedString<W>(
  textIn: Bytes,
  writer: W,
  quoteChar: u8,
  asciiOnly: boolean,
  json: boolean,
  encoding: Encoding,
  writeAll: (fmtSink: W, buf: Bytes) => void,
): void {
  // utf16 view over the same bytes (only used when encoding == Utf16).
  // Callers pass 2-byte-aligned even-length input for Utf16; `cast_slice`
  // panics (rather than UB) if that contract is violated.
  const text16: Lasting<u16[]> = encoding === Encoding.Utf16 ? loadedAll<u16>(textIn, 2, (from, at) => load16(from, at)) : [];
  const n = encoding === Encoding.Utf16 ? text16.length : textIn.length;
  let i: usize = 0;
  while (i < n) {
    const width =
      encoding === Encoding.Latin1 || encoding === Encoding.Ascii || encoding === Encoding.Utf16
        ? 1
        : wtf8ByteSequenceLengthWithInvalid(textIn[i]);
    const clampedWidth = Math.min(width, Math.max(n - i, 0));
    let c: i32;
    switch (encoding) {
      case Encoding.Utf8:
        if (width === 1) {
          // width 1 with a byte >= 0x80 is a stray continuation byte or an invalid lead.
          if (textIn[i] >= 128) c = MALFORMED;
          else c = textIn[i];
        } else {
          const buf = zeros(4);
          buf.set(textIn.subarray(i, i + clampedWidth));
          c = decodeWtf8RuneT<i32, typeof OfI32>(buf, width, MALFORMED, OfI32);
        }
        break;
      case Encoding.Ascii:
      case Encoding.Latin1:
        c = textIn[i];
        break;
      default:
        c = text16[i];
        break;
    }
    if (c === MALFORMED) {
      if (asciiOnly) writeAll(writer, bmpEscape(65533));
      else writeAll(writer, letters("\xef\xbf\xbd"));
      // One byte, not `width`, so the bytes after a truncated sequence survive.
      i++;
      continue;
    }
    if (canPrintWithoutEscape(c, asciiOnly)) {
      if (encoding === Encoding.Ascii || encoding === Encoding.Utf8) {
        const remain = textIn.subarray(i + clampedWidth);
        const j = indexOfNeedsEscapeForJavaScriptString(remain, quoteChar);
        if (j !== null) {
          writeAll(writer, textIn.subarray(i, i + clampedWidth));
          i += clampedWidth;
          writeAll(writer, remain.subarray(0, j));
          i += j;
        } else {
          writeAll(writer, textIn.subarray(i));
          break;
        }
      } else {
        const cp = zeros(4);
        const cpLen = encodeWtf8Rune(cp, c >>> 0);
        writeAll(writer, cp.subarray(0, cpLen));
        i += clampedWidth;
      }
      continue;
    }
    switch (c) {
      case 7:
        writeAll(writer, json ? letters("\\u0007") : letters("\\x07"));
        i++;
        break;
      case 8:
        writeAll(writer, letters("\\b"));
        i++;
        break;
      case 12:
        writeAll(writer, letters("\\f"));
        i++;
        break;
      case 10:
        writeAll(writer, quoteChar === ch("`") ? letters("\n") : letters("\\n"));
        i++;
        break;
      case 13:
        writeAll(writer, letters("\\r"));
        i++;
        break;
      case 11:
        writeAll(writer, json ? letters("\\u000B") : letters("\\v"));
        i++;
        break;
      case 92:
        writeAll(writer, letters("\\\\"));
        i++;
        break;
      case 34:
        writeAll(writer, quoteChar === ch('"') ? letters('\\"') : letters('"'));
        i++;
        break;
      case 39:
        writeAll(writer, quoteChar === ch("'") ? letters("\\'") : letters("'"));
        i++;
        break;
      case 96:
        writeAll(writer, quoteChar === ch("`") ? letters("\\`") : letters("`"));
        i++;
        break;
      case 36:
        if (quoteChar === ch("`")) {
          const nextIsBrace = encoding === Encoding.Utf16 ? i + 1 < n && text16[i + 1] === 123 : i + 1 < n && textIn[i + 1] === ch("{");
          writeAll(writer, nextIsBrace ? letters("\\$") : letters("$"));
        } else {
          writeAll(writer, letters("$"));
        }
        i++;
        break;
      case 9:
        writeAll(writer, quoteChar === ch("`") ? letters("\t") : letters("\\t"));
        i++;
        break;
      default:
        i += width;
        if (c <= 255 && !json) {
          const h = hex2Upper(c & 255);
          writeAll(writer, fourBytes(ch("\\"), ch("x"), h[0], h[1]));
        } else if (c <= 0xffff) {
          writeAll(writer, bmpEscape(c >>> 0));
        } else {
          writeAll(writer, surrogatePairEscape(c >>> 0));
        }
    }
  }
}

/**
 * `JSON.stringify(text)`, appended to `out`, byte for byte as JavaScript writes it. Unlike
 * [`quoteForJson`]: `\u001f` has lower case, and U+2028, U+2029 and U+FEFF stay as they are.
 * `text` is WTF-8: half a surrogate pair becomes `\udXXX`, malformed UTF-8 becomes U+FFFD.
 */
export function jsonStringify(text: Bytes, out: Pinned<Buf>): void {
  out.reserve(text.length + 2);
  out.push(ch('"'));
  let rest = text;
  for (;;) {
    const at = indexOfNeedsEscapeForJavaScriptString(rest, ch('"'));
    if (at === null) break;
    const plain = rest.subarray(0, at);
    const from = rest.subarray(at);
    out.add(plain);
    const byte = from[0];
    let taken: usize = 1;
    matched: {
      switch (byte) {
        case ch('"'):
        case ch("\\"):
          out.add(twoBytes(ch("\\"), byte));
          break matched;
        case 8:
          out.addShort(0x625cn, 2);
          break matched;
        case 12:
          out.addShort(0x665cn, 2);
          break matched;
        case 10:
          out.addShort(0x6e5cn, 2);
          break matched;
        case 13:
          out.addShort(0x725cn, 2);
          break matched;
        case 9:
          out.addShort(0x745cn, 2);
          break matched;
      }
      if (byte < ch(" ")) {
        const [high, low]: Bytes = hexByteLower(byte);
        out.pushAll(ch("\\"), ch("u"), ch("0"), ch("0"), high, low);
        break matched;
      }
      if (byte >= ch(" ") && byte < 128) {
        out.push(byte);
        break matched;
      }
      const width = wtf8ByteSequenceLengthWithInvalid(byte);
      const len = Math.min(width, from.length);
      const sequence = zeros(4);
      sequence.set(from.subarray(0, len));
      const c = width === 1 ? MALFORMED : decodeWtf8RuneT<i32, typeof OfI32>(sequence, width, MALFORMED, OfI32);
      if (c === MALFORMED) {
        out.addShort(0xbdbfefn, 3);
      } else if (c >= 55296 && c <= 57343) {
        const all = reversed(bytesOf16(c & 0xffff));
        const high = hexByteLower(all[0]);
        const low = hexByteLower(all[1]);
        out.pushAll(ch("\\"), ch("u"), high[0], high[1], low[0], low[1]);
        taken = len;
      } else {
        out.add(from.subarray(0, len));
        taken = len;
      }
    }
    rest = from.subarray(taken);
  }
  out.add(rest);
  out.push(ch('"'));
}

/** `jsonStringify` into a new `Vec`. */
export function jsonStringifyAlloc(text: Bytes): Buf {
  "use inline";
  const out = pinned(new Buf());
  jsonStringify(text, out);
  return out.moved();
}

/**
 * Port of `js_printer.quoteForJSON`. MOVE_DOWN so `bun_sourcemap` /
 * `bun_js_parser` can call it without depending on `bun_js_printer`.
 */
export function quoteForJson(text: Bytes, bytes: Pinned<MutableString>, asciiOnly: boolean): void {
  "use inline";
  // PERF: consider pre-growing via an estimated UTF-8 length — profile if it shows up on a hot path.
  bytes.appendChar(ch('"'));
  writePreQuotedString(text, bytes, ch('"'), asciiOnly, true, Encoding.Utf8, ownWriteAllBytes);
  bytes.appendChar(ch('"'));
}
