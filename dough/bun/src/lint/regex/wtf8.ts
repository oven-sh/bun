"use on demand";
"use among threads";
import { utf8Of } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { fromU32 } from "../../../rust/integers.ts";
import { Vec, pinned, roomy } from "../../../rust/vec.ts";
import { subarray } from "dough";
import { firstNonAscii } from "../../bun-core/string/immutable.ts";
import { wtf8CodepointAt } from "../../bun-core/string/immutable/wtf8-text.ts";

const REPLACEMENT: u32 = 65533;

/** The code point that starts at `i` and its length in bytes. `i` must be less than `s.len()`. */
export function codePointAt(s: Bytes, i: usize): [u32, usize] {
  "use inline";
  const found = wtf8CodepointAt(s, i);
  if (found[1] === 0) return [0, 1];
  return found;
}

/** If `i` is in the middle of a code point, returns that code point's start. Otherwise returns `i`. */
export function codePointStart(s: Bytes, i: usize): usize {
  let found: usize | null = null;
  for (let item = 1; item < 4; item++) {
    if (i < item) continue;
    const start = i - item;
    if (codePointAt(s, start)[1] > i - start) {
      found = start;
      break;
    }
  }
  return found ?? i;
}

export function leadSurrogate(cp: u32): u32 {
  "use inline";
  return 55296 + ((cp - 0x10000) >>> 10);
}

export function trailSurrogate(cp: u32): u32 {
  "use inline";
  return 56320 + ((cp - 0x10000) & 0x3ff);
}

/** If `i` is between the two halves of a four-byte character, returns that character. */
function astralSplitAt(s: Bytes, i: usize): u32 | null {
  "use inline";
  if (i < 2) return null;
  const start = i - 2;
  if (start >= s.length) return null;
  const lead = s[start];
  if (lead < 240) return null;
  const codePoint = codePointAt(s, start);
  if (codePoint[1] === 4) {
    const cp = codePoint[0];
    return cp;
  }
  return null;
}

/** The UTF-16 code unit that starts at `i` and its length in bytes. */
export function unitAt(s: Bytes, i: usize): [u32, usize] {
  "use inline";
  const b = i < s.length ? s[i] : 0;
  if (b < 128) return [b, 1];
  return unitOutsideAsciiAt(s, i, b);
}

/** Kept out of line so that the ASCII fast path in `unitAt` gets inlined. */
function unitOutsideAsciiAt(s: Bytes, i: usize, b: u8): [u32, usize] {
  if ((b & 192) === 128) {
    const cp = astralSplitAt(s, i);
    if (cp !== null) return [trailSurrogate(cp), 2];
    return [REPLACEMENT, 1];
  }
  const other = codePointAt(s, i);
  if (other[1] === 4) {
    const cp = other[0];
    return [leadSurrogate(cp), 2];
  }
  return other;
}

/** Appends `bytes` to a string. Anything that isn't a Unicode scalar value becomes U+FFFD. */
export function pushLossy(out: string, bytes: Bytes): string {
  let i: usize = 0;
  while (i < bytes.length) {
    const [cp, len]: [u32, usize] = codePointAt(bytes, i);
    out += utf8Of(fromU32(cp) ?? 65533);
    i += len;
  }
  return out;
}

/** The index in the UTF-16 form of `s` that the byte offset `offset` corresponds to. */
export function utf16Index(s: Bytes, offset: usize): usize {
  const offset2 = Math.min(offset, s.length);
  const head = offset2 <= s.length ? cut(s, 0, offset2) : NOTHING;
  const first = firstNonAscii(head);
  if (first === null) return offset2;
  let i: usize = first;
  let units: usize = i;
  while (i < offset2) {
    const len = unitAt(s, i)[1];
    units++;
    i += len;
  }
  return units;
}

/** Speeds up `utf16Index` for many offsets in one text. */
export class Utf16Index implements Value {
  constructor(
    /** Before this offset, every byte is one code unit. */
    readonly ascii: usize,
    /**
     * After that, one entry per `Utf16Index.STEP` bytes: the first offset at or after it where a
     * code unit starts, and that unit's index.
     */
    readonly marks: Pinned<Vec<[u32, u32]>>,
  ) {}

  static new(s: Bytes): Utf16Index {
    const ascii = firstNonAscii(s) ?? s.length;
    const marks = pinned(roomy<[u32, u32]>(Math.trunc((s.length - ascii) / UTF16_INDEX_STEP) + 1));
    let i: usize = ascii;
    let units: usize = ascii;
    while (i < s.length) {
      if (i >= ascii + marks.length * UTF16_INDEX_STEP) marks.push([i >>> 0, units >>> 0]);
      units++;
      const more = unitAt(s, i)[1];
      i += more;
    }
    return new Utf16Index(ascii, marks);
  }

  /** `utf16Index(s, offset)`, for the `s` it was built from. */
  of(s: Bytes, offset: usize): usize {
    const offset2 = Math.min(offset, s.length);
    if (offset2 <= this.ascii) return offset2;
    const after = Math.min(Math.trunc((offset2 - this.ascii) / UTF16_INDEX_STEP) + 1, this.marks.length);
    const all: Lasting<[u32, u32][]> = after <= this.marks.length ? subarray(this.marks.room, 0, after) : [];
    let mark: [u32, u32] | null = null;
    for (let i = all.length - 1; i >= 0; i--) {
      const item = all[i];
      if (item[0] <= offset2) {
        mark = item;
        break;
      }
    }
    const x: [usize, usize] = mark !== null ? [mark[0], mark[1]] : [this.ascii, this.ascii];
    let i: usize = x[0];
    let units: usize = x[1];
    while (i < offset2) {
      units++;
      const more = unitAt(s, i)[1];
      i += more;
    }
    return units;
  }
}

const UTF16_INDEX_STEP: usize = 128;
