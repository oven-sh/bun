"use on demand";
import { nanoseconds } from "../../../rust/system.ts";
import { persistCompileCache } from "../../../rust/testing.ts";
import { pinned } from "../../../rust/vec.ts";
import { u64, wrapU64 } from "dough";
import { isEmittingWatchKillSignal } from "../../jsc/posix-signal-handle.ts";
import { flush } from "../core/output.ts";
import { reloadProcess } from "../core/util.ts";
import { LocalKey } from "../std/thread/local.ts";

const AT_FIRST: [u64, boolean, boolean] | null = null;

let GRACE_HERE: PerThread<Pinned<LocalKey<[u64, boolean, boolean] | null>> | null> = null;
function GRACE(): Pinned<LocalKey<[u64, boolean, boolean] | null>> {
  return (GRACE_HERE ??= pinned(new LocalKey<[u64, boolean, boolean] | null>(AT_FIRST)));
}

export function armWatchReloadGraceTimer(clearScreen: boolean): void {
  "use inline";
  const grace = GRACE();
  const localkey = GRACE();
  const x = localkey.value;
  const x2 = wrapU64(nanoseconds(true) + 0x1dcd6500n);
  grace.value = x ?? [x2, clearScreen, false];
}

export function forceReloadIfDue(): void {
  const localkey = GRACE();
  const x = localkey.value;
  if (x === null) return;
  const [due, clearScreen, isPutOff] = x;
  const now = nanoseconds(true);
  if (!isPutOff && isEmittingWatchKillSignal()) {
    const localkey = GRACE();
    localkey.value = [wrapU64(now + 0x77359400n), clearScreen, true];
    return;
  }
  if (now >= due) {
    persistCompileCache();
    flush();
    reloadProcess(clearScreen, false);
  }
}
