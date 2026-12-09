"use on demand";
import type { IndexType } from "../../bun-alloc/index.ts";
import { type DirInfo, hashMapInstance } from "../../resolver/dir-info.ts";

export function slotPtrAt(index: IndexType): Pinned<DirInfo> | null | undefined {
  return hashMapInstance()!.atIndex(index) ?? undefined;
}
