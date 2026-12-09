"use on demand";
"use among threads";
import { type Bytes, NOTHING, cut } from "../../../rust/bytes.ts";
import { Vec, partitionPoint, pinned } from "../../../rust/vec.ts";
import { firstNonAscii } from "../../bun-core/string/immutable.ts";
import { codePointAt, codePointStart, leadSurrogate, trailSurrogate } from "./wtf8.ts";
import { NO_MATCH, type Text, TextKind } from "../../yarr/index.ts";

/**
 * UTF-8 or WTF-8 text, plus its UTF-16 form unless it's ASCII, which is already Latin-1. Built
 * once for all searches in a text.
 */
export class Subject implements Value {
  constructor(
    readonly bytes: Bytes,
    public isAscii: boolean,
    readonly units: Inline<Pinned<Vec<u16>>>,
    /** The start of each of `units` in `bytes`, then the length of `bytes`. Empty if `withOffsets` was false. */
    readonly offsets: Inline<Pinned<Vec<u32>>>,
  ) {}

  moved(): Subject {
    return new Subject(this.bytes, this.isAscii, this.units.moved(), this.offsets.moved());
  }

  /** `withOffsets` is needed for `Subject.indexOf` and `Subject.toOffsets`. */
  static new(bytes: Bytes, withOffsets: boolean): Subject {
    const subject = pinned(new Subject(bytes, /* isAscii */ true, /* units */ new Vec<u16>(512), /* offsets */ new Vec<u32>(512)));
    const first = firstNonAscii(bytes);
    if (first !== null && !subject.isTooLong()) subject.transcode(first, withOffsets);
    return subject.moved();
  }

  /** `first` is the offset of the first non-ASCII byte. */
  transcode(this: Pinned<Subject>, first: usize, withOffsets: boolean): void {
    "use cold";
    const bytes = this.bytes;
    this.isAscii = false;
    this.units.reserve(bytes.length);
    const head = first <= bytes.length ? cut(bytes, 0, first) : NOTHING;
    for (const item of head) this.units.push(item);
    if (withOffsets) {
      this.offsets.reserve(bytes.length + 1);
      const end = first >>> 0;
      for (let item = 0; item < end; item++) this.offsets.push(item);
    }
    let at: usize = first;
    while (at < bytes.length) {
      const [c, len]: [u32, usize] = codePointAt(bytes, at);
      if (withOffsets) this.offsets.push(at >>> 0);
      if (c > 0xffff) {
        this.units.push(leadSurrogate(c) & 0xffff);
        this.units.push(trailSurrogate(c) & 0xffff);
        if (withOffsets) this.offsets.push(((at >>> 0) + 2) >>> 0);
      } else {
        this.units.push(c & 0xffff);
      }
      at += len;
    }
    if (withOffsets) this.offsets.push(bytes.length >>> 0);
  }

  isTooLong(this: Pinned<Subject>): boolean {
    return this.bytes.length > SUBJECT_MAX_LEN;
  }

  text(this: Pinned<Subject>): Text {
    "use inline";
    if (this.isAscii) return { kind: TextKind.Latin1, value: this.bytes };
    return { kind: TextKind.Utf16, value: this.units.all() };
  }

  /**
   * If the byte offset `offset` is in the middle of a code point, returns that code point's
   * start. Otherwise returns `offset`.
   */
  codePointStart(this: Pinned<Subject>, offset: usize): usize {
    "use inline";
    if (this.isAscii) return offset;
    return codePointStart(this.bytes, offset);
  }

  /** The index in `Subject.text` of the unit that starts at or after the byte offset `offset`. */
  indexOf(this: Pinned<Subject>, offset: usize): u32 {
    "use inline";
    if (this.isAscii) return offset >>> 0;
    return partitionPoint(this.offsets.room, 0, this.offsets.length, start => start < offset) >>> 0;
  }

  /** True if `index` in `Subject.text` is between the halves of a surrogate pair. */
  splitsPair(this: Pinned<Subject>, index: u32): boolean {
    "use inline";
    if (!(index >= 1 && !this.isAscii)) return false;
    const before = index - 1;
    const to = before + 2;
    if (
      before <= to &&
      to <= this.units.length &&
      to - before === 2 &&
      this.units.room[before] >= 55296 &&
      this.units.room[before] <= 56319 &&
      this.units.room[before + 1] >= 56320 &&
      this.units.room[before + 1] <= 57343
    )
      return true;
    return false;
  }

  /** Converts indices in `Subject.text` to byte offsets. */
  toOffsets(this: Pinned<Subject>, indices: Lasting<u32[]>): void {
    "use inline";
    if (this.isAscii) return;
    for (let i = 0; i < indices.length; i++) {
      const at = indices[i];
      indices[i] = at < this.offsets.length ? this.offsets.room[at] : NO_MATCH;
    }
  }
}

/** The maximum length of a JavaScriptCore string. */
const SUBJECT_MAX_LEN: usize = 0x7fffffff;
