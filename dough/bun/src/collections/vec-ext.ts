"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { saturatingAddUsize } from "../../rust/formatting.ts";
import { type ListLike, Vec, pinned, roomy } from "../../rust/vec.ts";
import type { Decl, Property } from "../ast/g.ts";
import type { Dependency } from "../ast/nodes.ts";
import { drainFront } from "../bun-core/index.ts";

export function vecInitCapacity<T>(n: usize): Vec<T> {
  return roomy<T>(n);
}

export function vecInitOne<T extends { copy(): T }>(value: T): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(1));
  v.push(value.copy());
  return v.moved();
}

export function vecInitOne2<T>(value: T): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(1));
  v.push(value);
  return v.moved();
}

export function vecFromSlice_Decl(items: Lasting<Pinned<Decl>[]>): Vec<Pinned<Decl>> {
  "use inline";
  const v = pinned(roomy<Pinned<Decl>>(items.length));
  for (const item of items) v.push(item.copy());
  return v.moved();
}

export function vecFromSlice<T>(items: Lasting<T[]>): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(items.length));
  v.add(items);
  return v.moved();
}

export function vecFromArenaSlice2<T extends { copy(): T }>(items: Lasting<T[]>): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(items.length));
  for (const item of items) v.push(item.copy());
  return v.moved();
}

export function vecFromArenaSlice<T>(items: Lasting<T[]>): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(items.length));
  v.add(items);
  return v.moved();
}

export function vecSlice<U extends ListLike<V>, V>(self: Pinned<U>): Lasting<V[]> {
  return self.all();
}

export function vecSliceMut<T>(self: Pinned<Vec<T>>): Lasting<T[]> {
  return self.all();
}

export function vecSliceConst<U extends ListLike<V>, V>(self: Pinned<U>): Lasting<V[]> {
  return self.all();
}

export function vecAt<T>(self: Pinned<Vec<T>>, index: usize): T {
  return self.room[index];
}

export function vecMut<T>(self: Pinned<Vec<T>>, index: usize): T {
  return self.room[index];
}

export function vecLenU32<T>(self: Pinned<Vec<T>>): u32 {
  return self.length;
}

export function vecAppend<T>(self: Pinned<Vec<T>>, value: T): void {
  self.push(value);
}

export function vecAppend2<T extends { copy(): T }>(self: Pinned<Vec<T>>, value: T): void {
  self.push(value.copy());
}

export function vecAppendAssumeCapacity<T, U extends ListLike<T> = Vec<T>>(self: Pinned<U>, value: T): void {
  self.push(value);
}

export function vecAppendAssumeCapacity_Decl(self: Pinned<Vec<Pinned<Decl>>>, value: Pinned<Decl>): void {
  self.push(value.copy());
}

export function vecAppendSlice_Decl(self: Pinned<Vec<Pinned<Decl>>>, vals: Lasting<Pinned<Decl>[]>): void {
  "use inline";
  for (const val of vals) self.push(val.copy());
}

export function vecAppendSlice<T>(self: Pinned<Vec<T>>, vals: Lasting<T[]>): void {
  self.add(vals);
}

export function vecAppendSliceAssumeCapacity_Decl(self: Pinned<Vec<Pinned<Decl>>>, vals: Lasting<Pinned<Decl>[]>): void {
  "use inline";
  for (const val of vals) self.push(val.copy());
}

export function vecAppendSliceAssumeCapacity<T>(self: Pinned<Vec<T>>, vals: Lasting<T[]>): void {
  self.add(vals);
}

export function vecEnsureTotalCapacity(self: Pinned<Vec<Dependency>>, n: usize): void {
  "use inline";
  const need = Math.max(n - self.length, 0);
  self.reserve(need);
}

export function vecEnsureUnusedCapacity<U extends ListLike<unknown>>(self: Pinned<U>, n: usize): void {
  self.reserve(n);
}

export function vecShrinkRetainingCapacity<T>(self: Pinned<Vec<T>>, newLen: usize): void {
  self.truncate(newLen);
}

export function vecClearRetainingCapacity<T>(self: Pinned<Vec<T>>): void {
  self.length = 0;
}

export function vecDrainFront(self: Pinned<Buf>, n: usize): void {
  "use inline";
  drainFront(self, n);
}

export function vecOrderedRemove<T>(self: Pinned<Vec<T>>, index: usize): T {
  return self.remove(index);
}

export function vecOrderedRemove_GProperty(self: Pinned<Vec<Pinned<Property>>>, index: usize): Property {
  return self.remove(index).moved();
}

export function vecDeepCloneWith<T>(self: Pinned<Vec<T>>, cloneOne: (a: T) => T): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(self.length));
  for (const item of self.all()) v.push(cloneOne(item));
  return v.moved();
}

export function vecTryDeepCloneWith<T>(self: Pinned<Vec<T>>, cloneOne: (a: T) => T): Vec<T> {
  "use inline";
  const v = pinned(roomy<T>(self.length));
  for (const item of self.all()) v.push(cloneOne(item));
  return v.moved();
}

export class OffsetByteList implements Value {
  constructor(
    public head: usize,
    readonly byteList: Inline<Pinned<Buf>>,
  ) {}

  moved(): OffsetByteList {
    return new OffsetByteList(this.head, this.byteList.moved());
  }

  become(this: Pinned<OffsetByteList>, other: OffsetByteList): void {
    this.head = other.head;
    this.byteList.become(other.byteList);
  }

  swapWith(this: Pinned<OffsetByteList>, other: Pinned<OffsetByteList>): void {
    const old = this.moved();
    this.become(other);
    other.become(old);
  }

  static default(): Pinned<OffsetByteList> {
    return OffsetByteList.default2();
  }

  static default2(): OffsetByteList {
    return new OffsetByteList(0, new Buf());
  }

  write(this: Pinned<OffsetByteList>, bytes: Bytes): void {
    this.byteList.add(bytes);
  }

  remaining(this: Pinned<OffsetByteList>): Bytes {
    "use inline";
    return this.byteList.room.subarray(this.head, this.byteList.length);
  }

  consume(this: Pinned<OffsetByteList>, bytes: usize): void {
    this.head = saturatingAddUsize(this.head, bytes);
    const head = this.head;
    if (head >= this.byteList.length) {
      this.head = 0;
      this.byteList.length = 0;
      return;
    }
    if (head >= this.byteList.length - head) {
      const newLen = this.byteList.length - head;
      this.byteList.room.copyWithin(0, head, this.byteList.length);
      this.byteList.truncate(newLen);
      this.head = 0;
    }
  }

  len(this: Pinned<OffsetByteList>): usize {
    return this.byteList.length - this.head;
  }

  isEmpty(this: Pinned<OffsetByteList>): boolean {
    return this.len() === 0;
  }

  clearAndFree(this: Pinned<OffsetByteList>): void {
    // Drop on the taken value frees `byteList`; nothing is reused.
    this.become(OffsetByteList.default2());
  }
}
