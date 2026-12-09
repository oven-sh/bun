"use on demand";
import { divCeil } from "../../rust/integers.ts";
import { ThrownUsize } from "../../rust/lists.ts";
import { giveToPool, idleThreads, isOfPool, makeOnce, numberOfThread, setStackOfPool } from "../../rust/threads.ts";
import { filled, pinned, vecOf } from "../../rust/vec.ts";
import { deepenStack } from "../../sys/depth.ts";
import { Relaxed, catchUp, mostThreads } from "dough";
import { INLINE_REGION_THREADS, JoinableRegion, Region, WORKER_STACK_SIZE, dedicatedPool } from "../ahead.ts";
import { threadPoolEachWhile } from "./index.ts";
import type { PoolOfChecks, ThreadCaches } from "../sema/driver/index.ts";
import type { DynHost } from "../sema/resolve.ts";
import { POOL, create } from "../threading/work-pool.ts";

export function runsRegionsInline(): boolean {
  if (mostThreads() === 1) return true;
  using made = INLINE_REGION_THREADS.lock();
  const numberOfThread2 = numberOfThread();
  return made.unsynchronizedValue.all().includes(numberOfThread2);
}

export function isPoolThread(): boolean {
  return isOfPool();
}

export function askIdleThreads(it: Pinned<JoinableRegion>, region: Pinned<Region>, helpersLeft: Lasting<usize[]>, own: usize): void {
  if (helpersLeft[0] === 0) return;
  const wanted = Math.min(idleThreads(), Math.max(region.runsLeft() - own, 0));
  let was: usize = helpersLeft[0];
  let isDone = false;
  while (!isDone) {
    const left = was;
    const old = Relaxed.compareExchange(helpersLeft, 0, was, left - Math.min(wanted, left));
    isDone = old === was;
    was = old;
  }
  const result = isDone ? was : new ThrownUsize(was);
  const left: usize = result instanceof ThrownUsize ? 0 : result;
  scheduleHelpers(it, Math.min(wanted, left));
}

export function scheduleHelpers(it: Pinned<JoinableRegion>, helpers: usize): void {
  "use inline";
  for (let i = 0; i < helpers; i++) {
    giveToPool(given => {
      JoinableRegion.help(it);
    });
  }
}

export function forEachParallelInRuns(caches: ThreadCaches, threads: usize, count: usize, run: usize, work: (a: usize) => void): void {
  if (count === 0) return;
  const region = pinned(Region.new(caches, count, run, work));
  const runners = Math.min(Math.max(threads, 1), divCeil(count, run));
  if (runsRegionsInline()) {
    region.workOff();
    return;
  }
  if (isPoolThread()) {
    region.workOffWithIdleThreads(runners - 1);
    return;
  }
  if (runners === 1) {
    region.workOff();
    return;
  }
  if (dedicatedPool() === null) {
    makeOnce(POOL, 0, () => {
      create();
      return true;
    });
    catchUp();
  }
  threadPoolEachWhile(
    true,
    (given, given2, given3) => {
      region.workOff();
    },
    vecOf(filled<true>(runners - 1, true)).all(),
    () => {
      region.workOff();
    },
  );
}

export function PoolOfChecksGet(): PoolOfChecks | null {
  "use inline";
  useDedicatedPool("Bun Check");
  return null;
}

export function useDedicatedPool(given: string): void {
  deepenStack(WORKER_STACK_SIZE);
  // What is deeper than Bun goes takes the printer quadratic time.
  if (given === "Bun Format") setStackOfPool(WORKER_STACK_SIZE);
}

export function runWithStackOfLastRound(given: DynHost, work: () => void): void {
  "use inline";
  // The frames of the checker are smaller than those of rustc.
  deepenStack(320 << 20);
  work();
  deepenStack(WORKER_STACK_SIZE);
}
