"use on demand";
import { Buf, zeros } from "../../../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../../rust/bytes.ts";
import { Ref } from "../../../../rust/core.ts";
import { Vec, pinned } from "../../../../rust/vec.ts";
import { bitOf, latin1, subarray } from "dough";
import { OfU32, decodeWtf8RuneTMultibyte, elementLengthUtf8IntoUtf16, pushCodepointWtf8 } from "../../../ahead.ts";
import { decodeWtf16Raw, wtf8ByteSequenceLength } from "../../index.ts";
import { UNICODE_REPLACEMENT, firstNonAscii, indexOfCharUsize, isValidUtf8, wtf8ToUtf16Alloc } from "../immutable.ts";
import { charAndSize } from "../index.ts";
import { Utf8Chunks } from "../../../model/core/str/lossy.ts";

/**
 * The code point that starts at `at`, and its length in bytes, which is 0 at the end of `text`.
 * Half of a surrogate pair is itself. A byte that is part of no sequence is U+FFFD, one byte long.
 */
export function wtf8CodepointAt(text: Bytes, at: usize): [u32, usize] {
  const bytes: [u8, Bytes] | null = at <= text.length ? (text.length - at > 0 ? [text[at], text.subarray(at + 1)] : null) : null;
  if (bytes === null) return [0xffffffff, 0];
  const first = bytes[0];
  if (first < 128) return [first, 1];
  const len = wtf8ByteSequenceLength(first);
  const to = at + len;
  const sequence = at <= to && to <= text.length ? (len > 1 ? text.subarray(at, to) : null) : null;
  if (sequence !== null) {
    const bytes = zeros(4);
    bytes.set(sequence);
    const cp = decodeWtf8RuneTMultibyte<typeof OfU32, u32>(bytes, len, 0xffffffff, OfU32);
    if (cp !== 0xffffffff) return [cp, len];
  }
  return [UNICODE_REPLACEMENT, 1];
}

/**
 * The code points of `text`, each with the offset in bytes where it starts: `[...text]`. See
 * `wtf8CodepointAt`.
 */
export function wtf8Codepoints(text: Bytes): Wtf8Codepoints {
  return new Wtf8Codepoints(text, 0);
}

export class Wtf8Codepoints implements Value {
  constructor(
    readonly text: Bytes,
    readonly at: usize,
  ) {}

  withAt(value: usize): Wtf8Codepoints {
    "use inline";
    return new Wtf8Codepoints(this.text, value);
  }
}

export function wtf8CodepointsNext(self: Ref<Wtf8Codepoints>): [usize, u32] | null {
  "use inline";
  const at = self.value.at;
  const [cp, size]: [u32, usize] = wtf8CodepointAt(self.value.text, at);
  if (size === 0) return null;
  self.value = self.value.withAt(self.value.at + size);
  return [at, cp];
}

/** `[...text].length` */
export function wtf8CodepointCount(text: Bytes): usize {
  if (firstNonAscii(text) === null) return text.length;
  let iterator = wtf8Codepoints(text);
  let count = 0;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    count++;
  }
  return count;
}

/** The first code point of `text`. */
export function wtf8FirstCodepoint(text: Bytes): u32 | null {
  const x = wtf8CodepointsNext(new Ref<Wtf8Codepoints>(wtf8Codepoints(text)));
  return x !== null ? x[1] : null;
}

/** The number of UTF-16 code units of the code point `cp`. */
export function codepointLenUtf16(cp: u32): u32 {
  "use inline";
  if (cp > 0xffff) return 2;
  return 1;
}

/** `text.length` */
export function wtf8LenUtf16(text: Bytes): u32 {
  const nonAscii = firstNonAscii(text);
  if (nonAscii === null) return text.length >>> 0;
  if (nonAscii !== null && isValidUtf8(text)) return elementLengthUtf8IntoUtf16(text) >>> 0;
  let iterator = wtf8Codepoints(text);
  let sum: u32 = 0;
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    sum += codepointLenUtf16(result[1]);
  }
  return sum;
}

/**
 * `text.length` of the text of a file, which is read as Go reads it: a byte that is part of no
 * sequence of UTF-8 is one U+FFFD, and so is each of the three of half a surrogate pair.
 */
export function utf8LossyLenUtf16(text: Bytes): u32 {
  const nonAscii = firstNonAscii(text);
  if (nonAscii === null) return text.length >>> 0;
  if (nonAscii !== null && isValidUtf8(text)) return elementLengthUtf8IntoUtf16(text) >>> 0;
  let at: usize = 0;
  let units: u32 = 0;
  while (at < text.length) {
    const [cp, size]: [i32, usize] = charAndSize(text, at);
    units = (units + (cp > 0xffff ? 2 : 1)) >>> 0;
    at += Math.max(size, 1);
  }
  return units;
}

/**
 * `text.length` of the text of a file as `TextDecoder` and Node read it: the start of a sequence of
 * UTF-8 that does not go on is one U+FFFD, however many bytes it has. As `Utf16OffsetTable` counts.
 *
 * [`Utf16OffsetTable`]: super::Utf16OffsetTable
 */
export function utf8DecodedLenUtf16(text: Bytes): u32 {
  const nonAscii = firstNonAscii(text);
  if (nonAscii === null) return text.length >>> 0;
  if (nonAscii !== null && isValidUtf8(text)) return elementLengthUtf8IntoUtf16(text) >>> 0;
  const iterator: Pinned<Utf8Chunks> = new Utf8Chunks(text);
  let sum: u32 = 0;
  for (let chunk = iterator.next(); chunk !== null; chunk = iterator.next()) {
    const valid = elementLengthUtf8IntoUtf16(bytesOf(latin1(chunk.valid))) >>> 0;
    sum += (valid + bitOf(chunk.invalid.length !== 0)) >>> 0;
  }
  return sum;
}

/**
 * The offset in bytes of the UTF-16 index `index` of `text`. An index past the end is the length
 * of `text`, and one in the middle of a surrogate pair is the start of the pair.
 */
export function wtf8OffsetOfUtf16Index(text: Bytes, index: u32): usize {
  let units: u32 = 0;
  let iterator = wtf8Codepoints(text);
  for (;;) {
    const ref = new Ref<Wtf8Codepoints>(iterator);
    const result = wtf8CodepointsNext(ref);
    iterator = ref.value;
    if (result === null) break;
    const [at, cp] = result;
    units = (units + codepointLenUtf16(cp)) >>> 0;
    if (units > index) return at;
  }
  return text.length;
}

/**
 * `text.slice(start, end)` for indices that are not negative. An index in the middle of a surrogate pair is taken as the start
 * of the pair, where `slice` has half of it: of `"a😀"`, `(0, 2)` is `"a"` and `(2, 3)` is `"😀"`.
 */
export function wtf8SliceByUtf16(text: Bytes, start: u32, end: u32): Bytes {
  "use inline";
  const from = wtf8OffsetOfUtf16Index(text, start);
  const to = Math.max(wtf8OffsetOfUtf16Index(text, end), from);
  return from <= to && to <= text.length ? text.subarray(from, to) : NOTHING;
}

/**
 * Append `cp`, a code point or a UTF-16 code unit, to `buf`: a trail surrogate joins the lead
 * surrogate that `buf` ends with, as in `String.fromCharCode(0xD83D, 0xDE00)`.
 */
export function pushCodepointWtf8Joined(buf: Pinned<Buf>, cp: u32): void {
  if (
    cp >= 56320 &&
    cp <= 57343 &&
    buf.length >= 3 &&
    buf.room[buf.length - 3] === 237 &&
    buf.room[buf.length - 2] >= 160 &&
    buf.room[buf.length - 2] <= 175
  ) {
    const second = buf.room[buf.length - 2];
    const third = buf.room[buf.length - 1];
    const lead = 53248 | ((second & 63) << 6) | (third & 63);
    cp = (((0x10000 + (((lead - 55296) << 10) >>> 0)) >>> 0) + ((cp - 56320) >>> 0)) >>> 0;
    buf.truncate(buf.length - 3);
  }
  pushCodepointWtf8(buf, cp);
}

/** `buf += more`: the two halves of a surrogate pair that meet become one code point. */
export function pushWtf8(buf: Pinned<Buf>, more: Bytes): void {
  if (more.length >= 3 && more[0] === 237 && more[1] >= 176 && more[1] <= 191) {
    const second = more[1];
    const third = more[2];
    const rest = more.subarray(3);
    const trail = 53248 | ((second & 63) << 6) | (third & 63);
    pushCodepointWtf8Joined(buf, trail);
    buf.add(rest);
    return;
  }
  buf.add(more);
}

/** Whether `text` has half of a surrogate pair. */
export function wtf8HasSurrogate(text: Bytes): boolean {
  let rest = text;
  for (;;) {
    const at = indexOfCharUsize(rest, 237);
    if (at === null) break;
    const at2 = at + 1;
    if (at2 < rest.length && rest[at2] >= 160 && rest[at2] <= 191) return true;
    rest = rest.subarray(at + 1);
  }
  return false;
}

/**
 * `buf += text.toWellFormed()`: half of a surrogate pair becomes U+FFFD, and what is appended is
 * UTF-8 if `text` is WTF-8.
 */
export function pushWtf8WellFormed(buf: Pinned<Buf>, text: Bytes): void {
  for (;;) {
    const at = indexOfCharUsize(text, 237);
    if (at === null) break;
    const before = text.subarray(0, at);
    const rest = text.subarray(at);
    buf.add(before);
    if (rest.length >= 3 && rest[0] === 237 && rest[1] >= 160 && rest[1] <= 191 && rest[2] >= 128 && rest[2] <= 191) {
      const after = rest.subarray(3);
      buf.addShort(0xbdbfefn, 3);
      text = after;
    } else {
      buf.push(237);
      text = rest.subarray(1);
    }
  }
  buf.add(text);
}

/** The UTF-16 code units of `text`. `wtf8ToUtf16Alloc` for ASCII too. */
export function wtf8ToUtf16(text: Bytes): Vec<u16> {
  const wtf8ToUtf16Alloc2 = wtf8ToUtf16Alloc(text);
  let x: Pinned<Vec<u16>>;
  if (wtf8ToUtf16Alloc2 !== null) {
    x = wtf8ToUtf16Alloc2;
  } else {
    const all = pinned(new Vec<u16>());
    all.reserve(text.length);
    for (const item of text) all.push(item);
    x = all;
  }
  return x.moved();
}

/**
 * The UTF-16 code units that JavaScript has for `text`, whatever bytes it is made of. What isn't a valid sequence has become U+FFFD when
 * the file was read, as `TextDecoder` and Node read it: the start of a sequence that does not go on is one, however many bytes it
 * has. `wtf8ToUtf16` has one for each byte.
 */
export function wtf8DecodedUnits(text: Bytes): Pinned<Wtf8DecodedUnits> {
  return new Wtf8DecodedUnits(text, 0, null);
}

export class Wtf8DecodedUnits implements Value {
  constructor(
    public text: Bytes,
    public at: usize,
    /** The second half of the pair whose first half was the last unit. */
    public trail: u16 | null,
  ) {}

  next(this: Pinned<Wtf8DecodedUnits>): u16 | null {
    const trail = this.trail;
    this.trail = null as u16 | null;
    if (trail !== null) return trail;
    if (this.at > this.text.length) return null;
    const rest = this.text.subarray(this.at);
    const found = wtf8CodepointAt(rest, 0);
    if (found[1] === 0) return null;
    let cp: u32;
    let size: usize;
    if (found[0] === UNICODE_REPLACEMENT && found[1] === 1) {
      // U+FFFD itself has three bytes.
      const utf8Chunks = new Utf8Chunks(rest).next();
      const cut = utf8Chunks !== null ? utf8Chunks.invalid.length : 1;
      cp = UNICODE_REPLACEMENT;
      size = Math.max(cut, 1);
    } else {
      cp = found[0];
      size = found[1];
    }
    this.at += size;
    if (cp > 0xffff) {
      this.trail = 56320 | (cp & 0x3ff);
      return (55232 + (cp >>> 10)) & 0xffff;
    }
    return cp & 0xffff;
  }
}

/** The text that has the UTF-16 code units `units`. Half of a surrogate pair stays what it is. */
export function wtf16ToWtf8(units: Lasting<u16[]>): Buf {
  const text = pinned(new Buf(units.length));
  let rest = units;
  while (rest.length !== 0) {
    const [cp, len]: [u32, u8] = decodeWtf16Raw(rest);
    pushCodepointWtf8(text, cp);
    rest = subarray(rest, len);
  }
  return text.moved();
}
