"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Ref } from "../../rust/core.ts";
import { boxed } from "../../rust/pointers.ts";
import { callInternal } from "../../rust/script.ts";
import { pinned } from "../../rust/vec.ts";
import { OF_TEXT_TABLE } from "../common/tables.ts";
import { JSTYPE_Cell, type JSType } from "./jstype.ts";
import { jsValueAsPinnedArraybuffer } from "./jsvalue.ts";
import { vmReportExtraMemory } from "./vm.ts";
import { Bun__createUint8ArrayForCopy } from "../model/jsc/cpp.ts";
import { JSVALUE_ZERO, type JSValue } from "../model/jsc/js-value.ts";
import { boolTaken, unitTaken } from "../model/outside.ts";

export class ArrayBuffer implements Value {
  constructor(
    public ptr: Bytes | null,
    readonly byteLen: usize,
    readonly value: JSValue,
    readonly typedArrayType: JSType,
    readonly shared: boolean,
    /**
     * True for resizable ArrayBuffer or growable SharedArrayBuffer — borrowing
     * a slice from one is unsafe (it can shrink/reallocate underneath you).
     */
    readonly resizable: boolean,
    /** Set by `JSValue.as_pinned_arraybuffer` when an ArrayBuffer was actually pinned (as opposed to a bufferless view merely held); `ArrayBuffer.unpin` is a no-op otherwise. */
    public pinned: boolean,
  ) {}

  copy(): ArrayBuffer {
    return new ArrayBuffer(this.ptr, this.byteLen, this.value, this.typedArrayType, this.shared, this.resizable, this.pinned);
  }

  moved(): ArrayBuffer {
    return new ArrayBuffer(this.ptr, this.byteLen, this.value, this.typedArrayType, this.shared, this.resizable, this.pinned);
  }

  static default(): Pinned<ArrayBuffer> {
    "use inline";
    return new ArrayBuffer(
      /* ptr */ null,
      /* byteLen */ 0,
      JSVALUE_ZERO,
      /* typedArrayType */ JSTYPE_Cell,
      /* shared */ false,
      /* resizable */ false,
      /* pinned */ false,
    );
  }

  isDetached(this: Pinned<ArrayBuffer>): boolean {
    return this.ptr === null;
  }

  /** Releases the pin taken by `JSValue.as_pinned_arraybuffer`, if it took one. */
  unpin(this: Pinned<ArrayBuffer>): void {
    "use inline";
    if (this.pinned) jsValueUnpinArrayBuffer(this.value);
  }

  /**
   * Returns true if another thread can write to the bytes (`SharedArrayBuffer`) or JS that runs
   * during the call can unmap them with `resize()`.
   */
  canChangeUnderBorrow(this: Pinned<ArrayBuffer>): boolean {
    return this.shared || this.resizable;
  }

  /**
   * Returns a private copy of the bytes, or `null` if allocation fails. Never inlined, so the
   * compiler can't re-read the `SharedArrayBuffer` in place of the copy.
   */
  tryCopyBytes(this: Pinned<ArrayBuffer>): Pinned<Buf> | null {
    "use noinline";
    const bytes = this.byteSlice();
    const copy_ = pinned(new Buf());
    copy_.reserveExactly(bytes.length);
    copy_.add(bytes);
    return copy_;
  }

  /**
   * True if a pin doesn't keep these bytes mapped. `resize()` unmaps the pages it trims, and
   * `grow()` detaches a non-shared `WebAssembly.Memory`'s buffer regardless of the pin count,
   * which frees the old block immediately or when the memory is collected.
   * Copy these bytes if the borrow outlives the call.
   *
   * A call instead of a field, so that `asArrayBuffer` callers that never ask don't pay for the answer.
   */
  canBeFreedWhilePinned(this: Pinned<ArrayBuffer>): boolean {
    "use inline";
    return boolTaken(callInternal("JSC__JSValue__canBeFreedWhilePinned", [this.value.given()]));
  }

  static createBuffer(bytes: Bytes): JSValue {
    return Bun__createUint8ArrayForCopy(bytes, true);
  }

  static createUint8Array(bytes: Bytes): JSValue {
    return Bun__createUint8ArrayForCopy(bytes, false);
  }

  static fromTypedArray(value: JSValue): Pinned<ArrayBuffer> {
    return value.asArrayBuffer()!;
  }

  static fromArrayBuffer(value: JSValue): Pinned<ArrayBuffer> {
    return ArrayBuffer.fromTypedArray(value);
  }

  /**
   * The equivalent of
   *
   * ```js
   *    new ArrayBuffer(view.buffer, view.byteOffset, view.byteLength)
   * ```
   */
  byteSlice(this: Pinned<ArrayBuffer>): Bytes {
    "use inline";
    if (this.isDetached()) return OF_TEXT_TABLE;
    return this.ptr!.subarray(0, this.byteLen);
  }

  /**
   * The equivalent of
   *
   * ```js
   *    new ArrayBuffer(view.buffer, view.byteOffset, view.byteLength)
   * ```
   */
  slice(this: Pinned<ArrayBuffer>): Bytes {
    return this.byteSlice();
  }
}

/** Releases a pin on this value's backing `JSC.ArrayBuffer`. Only for a value whose pin actually pinned a buffer; prefer `ArrayBuffer.unpin`, which knows. */
export function jsValueUnpinArrayBuffer(self: JSValue): void {
  "use inline";
  unitTaken(callInternal("JSC__JSValue__unpinArrayBuffer", [self.given()]));
}

/**
 * A JS ArrayBuffer/view whose backing store is pinned (cannot be detached or
 * moved) for as long as this value lives; `root` additionally
 * GC-roots the cell. `Drop` releases what was taken. Constructed and dropped on the JS
 * thread.
 */
export class PinnedArrayBuffer implements Value {
  constructor(
    readonly buffer: Inline<Pinned<ArrayBuffer>>,
    public rooted: boolean,
    /**
     * Set when `copyIfFreeableWhilePinned` or
     * `write_to_scratch_if_wasm` replaced the JS storage.
     * Boxed because it is rare and this struct is moved by value on hot paths.
     */
    public copy_: Gc<Ref<NativeCopy>> | null,
  ) {}

  /**
   * Pin only — for a borrow the caller's own argument/stack keeps alive.
   * `null` if `value` is not an ArrayBuffer/view or its buffer could not be
   * materialized (see `JSValue.as_pinned_arraybuffer`); an already
   * detached view yields an empty buffer.
   */
  static pin(value: JSValue): Pinned<PinnedArrayBuffer> | null {
    const arrayBuffer = jsValueAsPinnedArraybuffer(value);
    let buffer: Pinned<ArrayBuffer>;
    if (arrayBuffer !== null) {
      buffer = arrayBuffer.copy();
    } else {
      // A detached view has nothing to pin and reads as empty.
      const arrayBuffer = value.asArrayBuffer();
      if (!(arrayBuffer !== null && arrayBuffer.isDetached())) return null;
      buffer = arrayBuffer;
    }
    return new PinnedArrayBuffer(buffer.copy(), false, null);
  }

  /** `pin` and GC-root — for a borrow that outlives the call (a work-pool job). */
  static root(value: JSValue): Pinned<PinnedArrayBuffer> | null {
    const this_ = PinnedArrayBuffer.pin(value);
    if (this_ === null) return null;
    this_.rooted = true;
    return this_;
  }

  /** Like `root`, but for a job that reads the bytes itself. See `copyIfFreeableWhilePinned`. */
  static rootReadOnly(value: JSValue): Pinned<PinnedArrayBuffer> | null {
    // Asking first makes the usual case a tail call, so the result isn't moved again.
    if (!boolTaken(callInternal("JSC__JSValue__canBeFreedWhilePinned", [value.given()]))) return PinnedArrayBuffer.root(value);
    const this_ = PinnedArrayBuffer.root(value);
    if (this_ === null) return null;
    let xLives = true;
    try {
      const copyIfFreeableWhilePinned = this_.copyIfFreeableWhilePinned();
      xLives = false;
      if (copyIfFreeableWhilePinned) return this_;
      this_.drop();
      return null;
    } finally {
      if (xLives) this_.drop();
    }
  }

  /**
   * Copies the bytes if they [`canBeFreedWhilePinned`](ArrayBuffer::can_be_freed_while_pinned),
   * so a later read can't fault. Returns `false` if the copy can't be allocated.
   */
  copyIfFreeableWhilePinned(this: Pinned<PinnedArrayBuffer>): boolean {
    "use inline";
    return !this.buffer.canBeFreedWhilePinned() || this.snapshot();
  }

  /** Copies the bytes, and later reads use the copy. Returns `false` if the copy can't be allocated. */
  snapshot(this: Pinned<PinnedArrayBuffer>): boolean {
    if (this.buffer.byteLen === 0 || this.copy_ !== null) return true;
    const bytes = this.buffer.byteSlice();
    const copy_ = pinned(new Buf());
    copy_.reserveExactly(bytes.length);
    copy_.add(bytes);
    vmReportExtraMemory(copy_.length);
    this.buffer.ptr = copy_.room;
    this.copy_ = boxed(new NativeCopy());
    return true;
  }

  drop(this: Pinned<PinnedArrayBuffer>): void {
    "use inline";
    this.buffer.unpin();
    if (this.rooted) return;
  }

  [Symbol.dispose](this: Pinned<PinnedArrayBuffer>): void {
    "use inline";
    this.drop();
  }
}

/** Native bytes that `buffer.ptr` points to instead of the JS storage. */
class NativeCopy implements Value {}

export class MarkedArrayBuffer implements Value {
  constructor(readonly buffer: Inline<Pinned<ArrayBuffer>>) {}

  static fromArrayBuffer(value: JSValue): Pinned<MarkedArrayBuffer> {
    "use inline";
    return new MarkedArrayBuffer(ArrayBuffer.fromArrayBuffer(value).moved());
  }

  slice(this: Pinned<MarkedArrayBuffer>): Bytes {
    return this.buffer.byteSlice();
  }
}
