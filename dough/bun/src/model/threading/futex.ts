"use on demand";
import { minU64 } from "../../../rust/integers.ts";
import { isWithThreads, u64, waitWhile, wrapI64 } from "dough";
import { ThrownFutexTimeoutError } from "../../common/records.ts";
import { threadPoolRunUntil } from "./thread-pool.ts";

export function wait(word: Lasting<u32[]>, expect: u32, timeoutNs: u64 | null): void {
  "use inline";
  if (timeoutNs === null) {
    if (isWithThreads()) waitWhile(word, 0, expect, -1n);
    else waitHere(word, expect);
    return;
  }
  if (waitWhile(word, 0, expect, wrapI64(minU64(timeoutNs, 0x7fffffffffffffffn)))) return;
  throw new ThrownFutexTimeoutError(true);
}

export function waitHere(word: Lasting<u32[]>, expect: u32): void {
  "use alone";
  threadPoolRunUntil(() => word[0] !== expect);
}
