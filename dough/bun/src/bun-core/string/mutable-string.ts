"use on demand";
import { Buf, zeros } from "../../../rust/buf.ts";
import { type Bytes, kept } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { ch, letters, u64 } from "dough";
import { intAsBytes } from "../fmt.ts";
import { Cursor, NewCodePointIterator } from "./immutable.ts";
import { isIdentifierContinue, isIdentifierStart, strictModeReservedWordRemap } from "./index.ts";
import { OfBridgeMutableStringAsWrite_2, Write, WriteWriteFmt, flush, splatByteAll2, writeByte } from "../util.ts";
import { ownWriteAllBytes } from "../../common/traits.ts";

export class MutableStringAsWrite extends Write {
  constructor(readonly it: Pinned<MutableString>) {
    super();
  }

  writeAll(a: Bytes): void {
    this.it.writeAllBytes(a);
  }

  flush(): void {
    flush(this.it);
  }

  writtenLen(): usize {
    return this.it.writtenLen();
  }

  writeByte(a: u8): void {
    writeByte(this.it, a, ownWriteAllBytes);
  }

  splatByteAll(a: u8, b: usize): void {
    splatByteAll2(this.it, a, b, ownWriteAllBytes);
  }

  writeFmt(a: string): void {
    WriteWriteFmt<Pinned<MutableString>, typeof OfBridgeMutableStringAsWrite_2>(this.it, a, OfBridgeMutableStringAsWrite_2);
  }
}

/**
 * A growable byte buffer: a thin wrapper over `Vec<u8>` (the global mimalloc
 * allocator is implicit).
 */
export class MutableString implements Value {
  constructor(readonly list: Inline<Pinned<Buf>>) {}

  moved(): MutableString {
    return new MutableString(this.list.moved());
  }

  become(this: Pinned<MutableString>, other: MutableString): void {
    this.list.become(other.list);
  }

  clone(this: Pinned<MutableString>): MutableString {
    return new MutableString(this.list.clone());
  }

  static default(): Pinned<MutableString> {
    return new MutableString(new Buf());
  }

  static init2048(): Pinned<MutableString> {
    return MutableString.init(0x800);
  }

  /** Snake-case alias of `init2048` for callers that spell it `init2048`. */
  static init20482(): Pinned<MutableString> {
    return MutableString.init(0x800);
  }

  clone2(this: Pinned<MutableString>): Pinned<MutableString> {
    "use inline";
    return MutableString.initCopyBuf(this.list);
  }

  isEmpty(this: Pinned<MutableString>): boolean {
    return this.list.length === 0;
  }

  growIfNeeded(this: Pinned<MutableString>, amount: usize): void {
    this.list.reserve(amount);
  }

  write(this: Pinned<MutableString>, bytes: Bytes): usize {
    "use inline";
    this.list.add(bytes);
    return bytes.length;
  }

  static init(capacity: usize): Pinned<MutableString> {
    "use inline";
    return new MutableString(capacity > 0 ? new Buf(capacity) : new Buf());
  }

  static initEmpty(): Pinned<MutableString> {
    return new MutableString(new Buf());
  }

  static initCopy(str: Bytes): Pinned<MutableString> {
    "use inline";
    const mutable = MutableString.init(str.length);
    mutable.copy(str);
    return mutable;
  }

  static initCopyBuf(str: Pinned<Buf>): Pinned<MutableString> {
    "use inline";
    const str2 = str.bytes();
    const mutable = MutableString.init(str2.length);
    mutable.copy(str2);
    return mutable;
  }

  /**
   * Convert `str` to a valid ES identifier, replacing any run of non
   * `ID_Continue` code points with a single `_`. Valid Unicode identifier
   * code points (including non-BMP) are preserved.
   */
  static ensureValidIdentifier(str: Bytes): Bytes {
    // The result could be either the input borrow or a fresh allocation;
    // rather than a lifetime + Cow we always return owned `Box<[u8]>` and
    // copy on the borrow paths.
    if (str.length === 0) return letters("_");
    let iterator = NewCodePointIterator.init(str);
    let cursor = Cursor.default();
    let hasNeededGap: boolean = false;
    let startI: usize = 0;
    const ref = new Ref<Cursor>(cursor);
    const result = iterator.next(ref);
    cursor = ref.value;
    if (!result) return letters("_");
    let needsGap: boolean;
    // Common case: no gap necessary. No allocation necessary.
    needsGap = !isIdentifierStart(cursor.c >>> 0);
    if (!needsGap) {
      // Are there any non-alphanumeric chars at all?
      for (;;) {
        const ref = new Ref<Cursor>(cursor);
        const result = iterator.next(ref);
        cursor = ref.value;
        if (!result) break;
        if (!isIdentifierContinue(cursor.c >>> 0)) {
          needsGap = true;
          startI = cursor.i;
          break;
        }
      }
    }
    if (!needsGap) {
      const remapped = strictModeReservedWordRemap(str) ?? str;
      return kept(remapped);
    }
    if (needsGap) {
      // the first letter can be a non-identifier start
      // https://github.com/oven-sh/bun/issues/2946
      const mutable = MutableString.initCopy(startI === 0 ? letters("_") : str.subarray(0, startI));
      needsGap = false;
      const items = str.subarray(startI);
      iterator = NewCodePointIterator.init(items);
      cursor = Cursor.default();
      for (;;) {
        const ref = new Ref<Cursor>(cursor);
        const result = iterator.next(ref);
        cursor = ref.value;
        if (!result) break;
        // skip the code point, replace it with a single _
        if (isIdentifierContinue(cursor.c >>> 0)) {
          if (needsGap) {
            mutable.appendChar(ch("_"));
            needsGap = false;
            hasNeededGap = true;
          }
          const i = cursor.i;
          const w = cursor.width;
          mutable.append(items.subarray(i, i + w));
        } else if (!needsGap) {
          needsGap = true;
        }
      }
      // If it ends with an emoji
      if (needsGap) {
        mutable.appendChar(ch("_"));
        hasNeededGap = true;
      }
      return mutable.toOwnedSlice();
    }
    return kept(str);
  }

  len(this: Pinned<MutableString>): usize {
    return this.list.length;
  }

  copy(this: Pinned<MutableString>, str: Bytes): void {
    this.list.reserve(Math.max(str.length - this.list.length, 0));
    if (this.list.length === 0) {
      this.list.add(str);
    } else {
      // Overwrite-then-extend replaces the range [0, str.len).
      const n = Math.min(str.length, this.list.length);
      this.list.room.set(str.subarray(0, n));
      if (str.length > n) this.list.add(str.subarray(n));
    }
  }

  growBy(this: Pinned<MutableString>, amount: usize): void {
    this.list.reserve(amount);
  }

  appendSlice(this: Pinned<MutableString>, items: Bytes): void {
    this.list.add(items);
  }

  appendSliceExact(this: Pinned<MutableString>, items: Bytes): void {
    "use inline";
    if (items.length === 0) return;
    this.list.reserveExactly(items.length);
    // After `reserveExact`, `extendFromSlice` is a single memcpy with
    // no further reallocation — same codegen as the raw `set_len` path.
    this.list.add(items);
  }

  reset(this: Pinned<MutableString>): void {
    this.list.length = 0;
  }

  appendChar(this: Pinned<MutableString>, char: u8): void {
    this.list.push(char);
  }

  append(this: Pinned<MutableString>, char: Bytes): void {
    this.list.add(char);
  }

  writeAllBytes(this: Pinned<MutableString>, buf: Bytes): void {
    this.append(buf);
  }

  writtenLen(this: Pinned<MutableString>): usize {
    return this.len();
  }

  appendInt(this: Pinned<MutableString>, int_: u64): void {
    "use inline";
    const b = zeros(20);
    this.list.add(intAsBytes(b, int_));
  }

  appendAssumeCapacity(this: Pinned<MutableString>, char: Bytes): void {
    this.list.add(char);
  }

  takeSlice(this: Pinned<MutableString>): Buf {
    "use inline";
    return this.list.taken().moved();
  }

  toOwnedSlice(this: Pinned<MutableString>): Bytes {
    "use inline";
    return this.list.taken().bytes();
  }

  /** Alias of `toOwnedSlice`; the global allocator is implicit. */
  toDefaultOwned(this: Pinned<MutableString>): Bytes {
    "use inline";
    return this.toOwnedSlice();
  }

  slice(this: Pinned<MutableString>): Bytes {
    return this.list.bytes();
  }

  writeAll(this: Pinned<MutableString>, bytes: Bytes): usize {
    "use inline";
    this.list.add(bytes);
    return bytes.length;
  }

  writeBytes(this: Pinned<MutableString>, buf: Bytes): usize | null {
    "use inline";
    this.list.add(buf);
    return buf.length;
  }
}
