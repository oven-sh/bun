"use on demand";
import { lock, unlock } from "../../../rust/threads.ts";
import type { Mutex } from "../../threading/mutex.ts";

export function MutexLock(it: Pinned<Mutex>): void {
  lock(it.impl_At);
}

export function unlockRaw(it: Pinned<Mutex> | null): void {
  unlock(it!.impl_At);
}
