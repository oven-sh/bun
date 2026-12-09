// The loop of the host for the first thread, while others are at work.
import { nextDue, runOnce, withoutScripts } from "../../engine/host/loop.ts";
import { hasTasks, loop, wait, withoutLooking } from "../net/poller.ts";
import { awaitInstaller, beforeSleeping, isBehind, withoutThreads } from "./threads.ts";

let due = Infinity;

/** Timers are objects of JavaScript. */
export function withTimers(run: () => void): void {
  withoutThreads(() => {
    run();
    due = nextDue();
  });
}

export function turnAmongThreads(most: number): void {
  const left = due - performance.now();
  if (left <= 0) withTimers(() => withoutScripts(runOnce));
  else if (isBehind()) withoutLooking(() => void (most > 0 && awaitInstaller()));
  else wait(most > 0 ? Math.min(left, most, beforeSleeping()) : 0);
}

export function turnAmongThreadsUntil(isDone: () => boolean): void {
  while (!isDone() && (due < Infinity || loop.alive > 0 || hasTasks() || loop.watching > loop.bystanders)) turnAmongThreads(1000);
}
