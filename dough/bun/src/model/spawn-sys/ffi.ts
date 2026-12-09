"use on demand";
import { forgetSignal, handleSignal, systemKill, systemWait } from "../../../rust/calls.ts";
import type { Aim } from "../../../rust/pointers.ts";
import { only } from "../../../rust/vec.ts";
import { Ordered, i64, int } from "dough";
import { checked } from "../libc/unix.ts";

export function kill(pid: i32, signal: i32): i32 {
  "use inline";
  return checked(systemKill(pid, signal)) | 0;
}

export function waitpid(pid: i32, status: Aim<i32> | null, options: i32): i32 {
  "use inline";
  return checked(systemWait(pid, options >>> 0)) | 0;
}

export const Bun__currentSyncPID: Lasting<i64[]> = only<i64>(0n);
const FORWARDED: Lasting<i32[]> = [6, 14, 1, 2, 15, 26, 24, 25, 12, 3, 29, 16];

export function Bun__registerSignalsForForwarding(): void {
  "use inline";
  for (const signal of FORWARDED) {
    handleSignal(signal, signal2 => {
      systemKill(int(Ordered.load(Bun__currentSyncPID, 0) & 0xffffffffn) | 0, signal2);
    });
  }
}

export function Bun__unregisterSignalsForForwarding(): void {
  "use inline";
  for (const item of FORWARDED) forgetSignal(item);
}
