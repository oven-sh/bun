"use on demand";
import { only } from "../../rust/vec.ts";
import { Ordered } from "dough";

const SHOULD_USE_WAITER_THREAD: Lasting<boolean[]> = only<boolean>(false);

/**
 * The waiter thread is the fallback for Linux without pidfd. kqueue
 * platforms always have EVFILT_PROC, and the thread's loop has no wakeup
 * for newly appended processes there, so the flag is not honoured on them.
 */
export function waiterThreadFlagSet(): void {
  SHOULD_USE_WAITER_THREAD[0] = true;
}

const DEFAULT_PDEATHSIG_ON_LINUX: Lasting<boolean[]> = only<boolean>(false);

export function shouldDefault(): boolean {
  return Ordered.load(DEFAULT_PDEATHSIG_ON_LINUX, 0);
}
