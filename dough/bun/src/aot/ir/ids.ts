"use on demand";
"use among threads";
import { orderOf } from "../../../rust/core.ts";
import { int } from "dough";

export function moduleIdCmp(self: ModuleId, other: ModuleId): int {
  return orderOf(self, other);
}

export type ModuleId = u32;

function moduleIdToWord(self: ModuleId): u32 {
  return (self - 1) >>> 0;
}

export function moduleIdIndex(self: ModuleId): usize {
  return moduleIdToWord(self);
}
