"use on demand";
"use among threads";
import { Ref } from "../../../rust/core.ts";
import { type Aim, aim, aimed } from "../../../rust/pointers.ts";
import { filled } from "../../../rust/vec.ts";
import { Ordered, Relaxed, copyOver, int, subarray, u64, widened } from "dough";
import "../../common/answers.ts";
import "../../model/sema/util/memory.ts";
import { Mutex, mutexGuardDrop } from "../../threading/mutex.ts";

export function atomicU32Add(self: Lasting<u32[]>, other: u32): u32 {
  return Relaxed.add(self, 0, other);
}

export function atomicU32Get(self: Lasting<u32[]>): u32 {
  return Ordered.load(self, 0);
}

export function atomicU32ISCHECKED(): boolean {
  return ATOMIC_IS_CHECKED;
}

export function cellU32Add(self: Aim<u32>, other: u32): u32 {
  "use inline";
  const old = aimed<u32>(self);
  aim<u32>(self, (aimed<u32>(self) + other) >>> 0);
  return old;
}

export function cellU32Get(self: Aim<u32>): u32 {
  return aimed<u32>(self);
}

export function cellU32ISCHECKED(): boolean {
  return CELL_IS_CHECKED;
}

const ATOMIC_IS_CHECKED: boolean = false;

export const CELL_IS_CHECKED: boolean = true;

/** A vector that threads append to. Its elements never move. They're in chunks of `1 << bits`. */
export class AppendVec<T, BITS extends Exact<number> = 10> implements Value {
  /** Elements below it are initialized, except those that a `push` in progress hasn't written yet. */
  private readonly lenAt: Inline<Lasting<u32[]>, 1>;

  private constructor(
    private chunks: Lasting<Lasting<T[]>[]>,
    len: u32,
    private readonly lock: Inline<Pinned<Mutex>>,
    private readonly bits: BITS,
  ) {
    this.lenAt = [len];
  }

  static new<T, BITS extends Exact<number>>(bits: BITS): AppendVec<T, BITS> {
    return new AppendVec<T, BITS>([], 0, Mutex.new().moved(), bits);
  }

  moved(): AppendVec<T, BITS> {
    return new AppendVec<T, BITS>(this.chunks, this.lenAt[0], this.lock.moved(), this.bits);
  }

  become(this: Pinned<AppendVec<T, BITS>>, other: AppendVec<T, BITS>): void {
    this.chunks = other.chunks;
    this.lenAt[0] = other.lenAt[0];
  }

  getLen(this: Pinned<AppendVec<T, BITS>>): u32 {
    return Ordered.load(this.lenAt, 0);
  }

  /** Appends `value` and returns its index. */
  push(this: Pinned<AppendVec<T, BITS>>, value: T): u32 {
    const index = Relaxed.add(this.lenAt, 0, 1);
    const at = index >>> this.bits;
    if (at >= this.chunks.length || this.chunks[at].length === 0) this.install(at);
    this.chunks[at][index & ((1 << this.bits) - 1)] = value;
    return index;
  }

  /** Returns element `index`, which must have been returned by `push`. */
  get(this: Pinned<AppendVec<T, BITS>>, index: u32): T {
    "use inline";
    return this.chunks[index >>> this.bits][index & ((1 << this.bits) - 1)];
  }

  private install(this: Pinned<AppendVec<T, BITS>>, at: u32): void {
    "use cold";
    const fresh = subarray(widened<T>([], 1 << this.bits), 0, 1 << this.bits);
    const alone = this.lock.lockGuard();
    try {
      if (at >= this.chunks.length) {
        const chunks = filled<Lasting<T[]>>(2 * at + 4, []);
        copyOver(chunks, 0, this.chunks);
        this.chunks = chunks;
      }
      if (this.chunks[at].length === 0) this.chunks[at] = fresh;
    } finally {
      mutexGuardDrop(alone);
    }
  }
}

/**
 * Flag in a number passed to `Segmented.getLayered`. If set, the number refers to the vector's own
 * elements, not to the shared vector underneath it. Every element index is below `OWN`.
 */
export const OWN: u32 = 1 << 30;

/**
 * A run of consecutive placeholder elements in one `Segmented`. Only the owner of this value can
 * replace them.
 */
export class Placeholders implements Value {
  constructor(
    readonly next: u32,
    readonly end: u32,
  ) {}

  withNext(value: u32): Placeholders {
    "use inline";
    return new Placeholders(value, this.end);
  }

  static default(): Placeholders {
    return new Placeholders(0, 0);
  }

  isEmpty(): boolean {
    return this.next === this.end;
  }

  /** Returns the index of the first remaining placeholder. */
  first(): u32 | null {
    return !this.isEmpty() ? this.next : null;
  }
}

/** One placeholder taken from a `Placeholders`. */
export class Placeholder implements Value {
  constructor(readonly index: u32) {}
}

export function placeholdersTakeFirst(self: Ref<Placeholders>): Placeholder | null {
  "use inline";
  const index = self.value.first();
  if (index === null) return null;
  self.value = self.value.withNext((self.value.next + 1) >>> 0);
  return new Placeholder(index);
}

export function semaUtilMemoryAtomicZeroedSliceInZeroed149029(len: usize): Lasting<u16[]> {
  return filled<u16>(len, 0);
}

/** Returns the number of series `index` of `group`. `index` must be below 2^28. */
export function growingSeries(group: usize, index: u32): usize {
  "use inline";
  return int(u64(group * 0x10000000) | u64(index));
}
