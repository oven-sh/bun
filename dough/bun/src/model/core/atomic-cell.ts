"use on demand";
import { Ref } from "../../../rust/core.ts";
import { ThrownOptionNonNullBSSMapInnerDirInfo2048True } from "../../common/records.ts";
import type { BSSMapInner } from "../alloc.ts";
import type { DirInfo } from "../../resolver/dir-info.ts";

export function newAtomicCell<T>(value: T): T {
  return value;
}

export function atomicCellCompareExchange(
  self: Gc<Ref<Pinned<BSSMapInner<Pinned<DirInfo>>> | null>>,
  current: Pinned<BSSMapInner<Pinned<DirInfo>>> | null,
  new_: Pinned<BSSMapInner<Pinned<DirInfo>>> | null,
): Pinned<BSSMapInner<Pinned<DirInfo>>> | null {
  "use inline";
  const old = self.value;
  if (old !== current) throw new ThrownOptionNonNullBSSMapInnerDirInfo2048True(old);
  self.value = new_;
  return old;
}
