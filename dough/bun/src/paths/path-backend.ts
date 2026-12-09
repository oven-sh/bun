"use on demand";
import { Buf, oneByte } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { nextMultipleOf } from "../../rust/integers.ts";
import { pinned } from "../../rust/vec.ts";
import { ENABLE_LOGS } from "../bun-core/env.ts";
import { ThrownNameTooLong } from "../common/records.ts";
import type { GenericPath, ResetScope } from "./path.ts";
import { u8NUL } from "./path-unit.ts";

/** Passed by value to out-of-line helpers, so that a path can stay in registers. */
class RawBuf implements Value {
  constructor(
    readonly ptr: Bytes,
    readonly capacity: usize,
  ) {}

  /** Leaves room for what is pushed later. */
  static withRoomFor(capacity: usize): RawBuf {
    "use noinline";
    // Nearly every path fits. mimalloc takes no longer for this than for less.
    const capacity2 = nextMultipleOf(capacity + MIN_SPARE, STEP);
    return RawBuf.fromVec(new Buf(capacity2));
  }

  static fromVec(vec: Pinned<Buf>): RawBuf {
    "use inline";
    const capacity = vec.room.length;
    return new RawBuf(vec.room, capacity);
  }

  /** SAFETY: `self` came from `fromVec`, has `len` initialized units and is not used again. */
  intoVec(len: usize): Buf {
    return Buf.over(this.ptr, len);
  }

  /** SAFETY: as for `intoVec`. */
  grow(len: usize, capacity: usize): RawBuf {
    "use cold";
    const vec = pinned(this.intoVec(len));
    vec.reserve(capacity - len);
    return RawBuf.fromVec(vec);
  }
}

const MIN_SPARE: usize = 64;
const STEP: usize = 0x100;

/** Allocates on the first write. */
export class HeapBackend implements Value {
  constructor(public value: RawBuf) {}

  moved(): HeapBackend {
    return new HeapBackend(this.value);
  }

  become(this: Pinned<HeapBackend>, other: HeapBackend): void {
    this.value = other.value;
  }

  static default(): Pinned<HeapBackend> {
    return HeapBackend.default2();
  }

  static default2(): HeapBackend {
    "use inline";
    return new HeapBackend(new RawBuf(oneByte(u8NUL()), 0));
  }

  static output(given: Pinned<GenericPath<Pinned<HeapBackend>>>): GenericPath<Pinned<HeapBackend>> {
    return given.moved();
  }

  static outputResetScope(given: Pinned<ResetScope<Pinned<HeapBackend>>>): ResetScope<Pinned<HeapBackend>> {
    "use inline";
    return given.moved();
  }

  static output_3(given: true): void {
    "use inline";
  }

  asPtr(this: Pinned<HeapBackend>): Bytes | null {
    "use inline";
    // A path still live at `exit` never drops. LeakSanitizer finds it only if it keeps a stack slot.
    if (ENABLE_LOGS) {
    }
    return this.value.ptr;
  }

  asUninitSliceMut(this: Pinned<HeapBackend>): Bytes {
    return this.value.ptr.subarray(0, this.value.capacity);
  }

  grow(this: Pinned<HeapBackend>, len: usize, capacity: usize): void {
    "use inline";
    this.value = this.value.capacity === 0 ? RawBuf.withRoomFor(capacity) : this.value.grow(len, capacity);
  }
}

/** `N` inline units, NUL included. */
export class StackBackend<N extends number> implements Value {
  constructor(public value: Bytes) {}

  static output(self: true | ThrownNameTooLong): void {
    if (self instanceof ThrownNameTooLong) throw self;
  }

  asPtr(this: Pinned<StackBackend<N>>): Bytes | null {
    return this.value;
  }

  asUninitSliceMut(this: Pinned<StackBackend<N>>): Bytes {
    return this.value;
  }

  grow(this: Pinned<StackBackend<N>>, given: usize, given2: usize): void {
    throw new ThrownNameTooLong(true);
  }
}
