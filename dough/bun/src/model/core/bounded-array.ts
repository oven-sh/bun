"use on demand";
import { Buf } from "../../../rust/buf.ts";
import { type Bytes, NOTHING } from "../../../rust/bytes.ts";
import { Vec, type VecLike } from "../../../rust/vec.ts";
import { MatchedParamEntry } from "../../ahead.ts";
import type { Arg } from "../../ast/g.ts";
import { ThrownOverflowError } from "../../common/records.ts";

export class BoundedArrayAligned<T, N extends Exact<number>, U extends VecLike<T> = Vec<T>> implements Value {
  constructor(
    readonly value: Inline<Pinned<U>>,
    readonly n: N,
  ) {}

  moved(): BoundedArrayAligned<T, N, U> {
    return new BoundedArrayAligned<T, N, U>(this.value.moved(), this.n);
  }

  become(this: Pinned<BoundedArrayAligned<T, N, U>>, other: BoundedArrayAligned<T, N, U>): void {
    this.value.become(other.value);
  }

  static new<T, N extends Exact<number>>(n: N): BoundedArrayAligned<T, N> {
    return new BoundedArrayAligned<T, N>(new Vec<T>(), n);
  }

  static newU8<N extends Exact<number>>(n: N): BoundedArrayAligned<u8, N, Buf> {
    return new BoundedArrayAligned<u8, N, Buf>(new Buf(), n);
  }

  slice(this: Pinned<BoundedArrayAligned<T, N>>): Lasting<T[]> {
    return this.value.all();
  }

  sliceU8(this: Pinned<BoundedArrayAligned<u8, N, Buf>>): Bytes {
    return this.value.bytes();
  }

  constSlice(this: Pinned<BoundedArrayAligned<T, N>>): Lasting<T[]> {
    return this.value.all();
  }

  constSliceU8(this: Pinned<BoundedArrayAligned<u8, N, Buf>>): Bytes {
    return this.value.bytes();
  }

  len(this: Pinned<BoundedArrayAligned<T, N, U>>): usize {
    return this.value.length;
  }

  clear(this: Pinned<BoundedArrayAligned<T, N, U>>): void {
    this.value.length = 0;
  }

  pop(this: Pinned<BoundedArrayAligned<T, N, U>>): T | null {
    return this.value.length > 0 ? this.value.pop() : null;
  }

  resize(this: Pinned<BoundedArrayAligned<MatchedParamEntry, N>>, len: usize): void {
    "use inline";
    if (len > 64) throw new ThrownOverflowError(true);
    const x = (): MatchedParamEntry => {
      return new MatchedParamEntry(NOTHING, NOTHING);
    };
    this.value.resizeWith(len, x);
  }

  resizeU8(this: Pinned<BoundedArrayAligned<u8, N, Buf>>, len: usize): void {
    "use inline";
    if (len > 0x1200) throw new ThrownOverflowError(true);
    const x = (): u8 => {
      return 0;
    };
    this.value.resizeWith(len, x);
  }

  ensureUnusedCapacity<KIND extends Exact<number>>(this: Pinned<BoundedArrayAligned<T, N, U>>, more: usize, kind: KIND): void {
    "use inline";
    if (this.value.length + more > kind) throw new ThrownOverflowError(true);
  }

  static fromSlice(m: Bytes): BoundedArrayAligned<u8, 9, Buf> {
    "use inline";
    if (m.length > 9) throw new ThrownOverflowError(true);
    return new BoundedArrayAligned<u8, 9, Buf>(Buf.of(m), 9);
  }

  appendAssumeCapacityArg(this: Pinned<BoundedArrayAligned<Pinned<Arg>, N>>, arg: Pinned<Arg>): void {
    this.value.push(arg.copy());
  }

  appendAssumeCapacity(this: Pinned<BoundedArrayAligned<T, N, U>>, item: T): void {
    this.value.push(item);
  }

  appendSliceAssumeCapacity<U extends VecLike<T> & { add(items: V): void }, V>(this: Pinned<BoundedArrayAligned<T, N, U>>, items: V): void {
    this.value.add(items);
  }
}
