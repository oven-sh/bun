"use on demand";
import { u64, wrapU64 } from "dough";

/** The number by which `(high, low)` is ordered. */
export function numberOfPair(high: u32, low: u32): u64 {
  "use inline";
  return wrapU64(u64(high) << 32n) | u64(low);
}
