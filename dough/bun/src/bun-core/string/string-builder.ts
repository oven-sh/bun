"use on demand";
import { zeros } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { OF_TEXT_TABLE } from "../../ahead.ts";
import { bufPrintLen, fmtCount } from "../../bun-alloc/index.ts";
import { bufPrintZ } from "../fmt.ts";
import { intoRaw, take } from "../global.ts";
import { StringPointer, zStrLen, zStrNulTerminate } from "../util.ts";

/**
 * Two-phase string builder: callers first `count()` every slice they will
 * append, then `allocate()` once, then `append()` each slice. Returned slices
 * point into the single backing buffer.
 *
 */
export class StringBuilder implements Value {
  constructor(
    public len: usize,
    public cap: usize,
    public ptr: Bytes | null,
  ) {}

  moved(): StringBuilder {
    return new StringBuilder(this.len, this.cap, this.ptr);
  }

  become(this: Pinned<StringBuilder>, other: StringBuilder): void {
    this.len = other.len;
    this.cap = other.cap;
    this.ptr = other.ptr;
  }

  static default(): Pinned<StringBuilder> {
    return new StringBuilder(0, 0, null);
  }

  countZ(this: Pinned<StringBuilder>, slice: Bytes): void {
    this.cap += slice.length + 1;
  }

  count(this: Pinned<StringBuilder>, slice: Bytes): void {
    this.cap += slice.length;
  }

  allocate(this: Pinned<StringBuilder>): void {
    "use inline";
    const buf = zeros(this.cap);
    this.ptr = intoRaw(buf);
    this.len = 0;
  }

  appendZ(this: Pinned<StringBuilder>, slice: Bytes): Bytes {
    // didn't count everything
    // must call allocate first
    const start = this.len;
    const dst = this.writable();
    dst.set(slice);
    this.len += slice.length + 1;
    return zStrNulTerminate(this.allocatedSlice().subarray(start), slice.length);
  }

  append(this: Pinned<StringBuilder>, slice: Bytes): Bytes {
    // didn't count everything
    // must call allocate first
    const start = this.len;
    const dst = this.writable();
    dst.set(slice);
    this.len += slice.length;
    return this.allocatedSlice().subarray(start, start + slice.length);
  }

  addConcat(this: Pinned<StringBuilder>, slices: Lasting<Bytes[]>): StringPointer {
    const start = this.len;
    const alloc = this.allocatedSlice();
    let remain = alloc.subarray(start);
    let len: usize = 0;
    for (const slice of slices) {
      remain.set(slice);
      remain = remain.subarray(slice.length);
      len += slice.length;
    }
    return this.add(len);
  }

  add(this: Pinned<StringBuilder>, len: usize): StringPointer {
    // didn't count everything
    // must call allocate first
    const start = this.len;
    this.len += len;
    return new StringPointer(start >>> 0, len >>> 0);
  }

  appendCount(this: Pinned<StringBuilder>, slice: Bytes): StringPointer {
    // didn't count everything
    // must call allocate first
    const start = this.len;
    const dst = this.writable();
    dst.set(slice);
    this.len += slice.length;
    return new StringPointer(start >>> 0, slice.length >>> 0);
  }

  appendCountZ(this: Pinned<StringBuilder>, slice: Bytes): StringPointer {
    // didn't count everything
    // must call allocate first
    const start = this.len;
    const dst = this.writable();
    dst.set(slice);
    dst[slice.length] = 0;
    this.len += slice.length;
    this.len++;
    return new StringPointer(start >>> 0, slice.length >>> 0);
  }

  fmt(this: Pinned<StringBuilder>, args: string): Bytes {
    // didn't count everything
    // must call allocate first
    const start = this.len;
    const written = bufPrintLen(this.writable(), args)!;
    this.len += written;
    return this.allocatedSlice().subarray(start, start + written);
  }

  fmtAppendCountZ(this: Pinned<StringBuilder>, args: string): StringPointer {
    // didn't count everything
    // must call allocate first
    const off = this.len;
    const written = zStrLen(bufPrintZ(this.writable(), args)!);
    this.len += written;
    this.len++;
    return new StringPointer(off >>> 0, written >>> 0);
  }

  fmtCount(this: Pinned<StringBuilder>, args: string): void {
    "use inline";
    const more = fmtCount(args);
    this.cap += more;
  }

  allocatedSlice(this: Pinned<StringBuilder>): Bytes {
    "use inline";
    const ptr = this.ptr;
    if (ptr === null) return OF_TEXT_TABLE;
    return ptr.subarray(0, this.cap);
  }

  /**
   * Immutable view of the bytes appended so far (`ptr[0..len]`). Safe wrapper
   * for the recurring `unsafe { ffi::slice(self.ptr.unwrap().as_ptr(), self.len) }`
   * pattern at call sites.
   */
  writtenSlice(this: Pinned<StringBuilder>): Bytes {
    "use inline";
    const ptr = this.ptr;
    if (ptr === null) return OF_TEXT_TABLE;
    return ptr.subarray(0, this.len);
  }

  writable(this: Pinned<StringBuilder>): Bytes {
    "use inline";
    const ptr = this.ptr;
    if (ptr === null) return OF_TEXT_TABLE;
    const by = this.len;
    return ptr.subarray(by, by + (this.cap - this.len));
  }

  /**
   * Transfer ownership of the underlying memory to a slice.
   *
   * After calling this, you are responsible for freeing the underlying memory.
   * This StringBuilder should not be used after calling this function.
   */
  moveToSlice(this: Pinned<StringBuilder>): Bytes {
    // Reconstruct the Box (allocated in allocate) and hand
    // it back.
    //
    // `take()` first: `*self = Self::default()` drops the old value, and
    // `Drop` frees the buffer when `ptr` is still `Some` — leaving it set
    // here would free the allocation we're about to hand back.
    const ptr = this.ptr;
    this.ptr = null;
    if (ptr === null) {
      this.become(StringBuilder.default());
      return NOTHING;
    }
    const cap = this.cap;
    this.become(StringBuilder.default());
    return take<Bytes>(ptr.subarray(0, cap));
  }
}
