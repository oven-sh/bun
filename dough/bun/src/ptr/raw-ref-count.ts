"use on demand";
import { type Aim, aim, aimed } from "../../rust/pointers.ts";

export const enum DecrementResult {
  KeepAlive,
  ShouldDestroy,
}

/** `RawRefCount(u32, .single_threaded)`. */
export type RawRefCount = u32;

/** Usually the initial count should be 1. */
export function rawRefCountInit(initialCount: u32): RawRefCount {
  return initialCount;
}

export function rawRefCountDecrement(self: Aim<RawRefCount>): DecrementResult {
  "use inline";
  aim<u32>(self, (aimed<u32>(self) - 1) >>> 0);
  if (aimed<u32>(self) === 0) return DecrementResult.ShouldDestroy;
  return DecrementResult.KeepAlive;
}
