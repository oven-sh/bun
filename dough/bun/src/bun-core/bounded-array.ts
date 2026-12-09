"use on demand";
import { Buf } from "../../rust/buf.ts";
import type { Bytes } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { type SliceOf, Vec, type VecLike, pinned } from "../../rust/vec.ts";
import { ErrorTag, ThrownErrorError } from "./error.ts";
import type { LineRange } from "./string/immutable.ts";
import { ThrownOverflowError } from "../common/records.ts";
import { BoundedArrayAligned } from "../model/core/bounded-array.ts";

export function overflowErrorFmt(formatter: Formatter): true | null {
  "use inline";
  formatter.add("Overflow");
  return true;
}

export function boundedArrayAlignedDefault<T_, BUFFER_CAPACITY extends Exact<number>>(
  bufferCapacity: BUFFER_CAPACITY,
): Pinned<BoundedArrayAligned<T_, BUFFER_CAPACITY>> {
  return BoundedArrayAligned.new(bufferCapacity);
}

export function boundedArrayAlignedDefault2<BUFFER_CAPACITY extends Exact<number>>(
  bufferCapacity: BUFFER_CAPACITY,
): Pinned<BoundedArrayAligned<u8, BUFFER_CAPACITY, Buf>> {
  return pinned(BoundedArrayAligned.newU8(bufferCapacity));
}

/** Extend the slice by 1 element. */
export function boundedArrayAlignedAppend<T_, BUFFER_CAPACITY extends number>(
  self: Pinned<BoundedArrayAligned<T_, BUFFER_CAPACITY>>,
  item: T_,
): void {
  "use inline";
  // A plain `*slot = item` write would drop the (uninitialized) prior occupant
  // of the slot first — UB that manifests as a bad free when `T` owns heap memory.
  self.ensureUnusedCapacity(1, self.n);
  self.appendAssumeCapacity(item);
}

/** Append the slice of items to the slice. */
function boundedArrayAlignedAppendSlice<
  T_,
  BUFFER_CAPACITY extends number,
  KIND extends Exact<number>,
  U extends VecLike<T_> & { add(items: V): void },
  V extends SliceOf<T_>,
>(self: Pinned<BoundedArrayAligned<T_, BUFFER_CAPACITY, U>>, items: V, kind: KIND): void {
  "use inline";
  self.ensureUnusedCapacity(items.length, kind);
  self.appendSliceAssumeCapacity<U, V>(items);
}

export function boundedArrayAlignedAsSlice<T_, BUFFER_CAPACITY extends number>(
  self: Pinned<BoundedArrayAligned<T_, BUFFER_CAPACITY>>,
): Lasting<T_[]> {
  return self.constSlice();
}

export function boundedArrayAlignedAsSlice_U85(self: Pinned<BoundedArrayAligned<u8, 5, Buf>>): Bytes {
  return self.constSliceU8();
}

export function boundedArrayAlignedAsMutSlice(self: Pinned<BoundedArrayAligned<Bytes, 1>>): Lasting<Bytes[]> {
  return self.slice();
}

export function boundedArrayAlignedPush<T_, BUFFER_CAPACITY extends number>(
  self: Pinned<BoundedArrayAligned<T_, BUFFER_CAPACITY>>,
  item: T_,
): void {
  "use inline";
  boundedArrayAlignedAppend<T_, BUFFER_CAPACITY>(self, item);
}

export function boundedArrayAlignedExtendFromSlice(self: Pinned<BoundedArrayAligned<LineRange, 1>>, items: Lasting<LineRange[]>): void {
  "use inline";
  boundedArrayAlignedAppendSlice<LineRange, 1, 1, Vec<LineRange>, Lasting<LineRange[]>>(self, items, 1);
}

export function boundedArrayAlignedWriteAll(self: Pinned<BoundedArrayAligned<u8, 1024, Buf>>, buf: Bytes): void {
  "use inline";
  try {
    boundedArrayAlignedAppendSlice<u8, 1024, 0x400, Buf, Bytes>(self, buf, 0x400);
  } catch (e) {
    if (!(e instanceof ThrownOverflowError)) throw e;
    throw new ThrownErrorError({ kind: ErrorTag.NoSpaceLeft });
  }
}
