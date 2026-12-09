"use on demand";
"use among threads";
import { makeOnce } from "../../../../rust/threads.ts";
import { catchUp } from "dough";
import { type ThreadCaches, dedicatedPool, forEachParallelWhile } from "../index.ts";
import { GuardedBy2 } from "../../../threading/guarded.ts";
import { POOL, create } from "../../../threading/work-pool.ts";

export function dropThreadCaches(caches: ThreadCaches): void {
  using made = caches.idle.lock();
  made.unsynchronizedValue.length = 0;
}

export function runOnOneThreadWhile(caches: ThreadCaches, onOneThread: () => void, meanwhile: () => void): [true, true] {
  const task = GuardedBy2.new<(() => void) | null>(onOneThread);
  const result = GuardedBy2.new<true | null>(null);
  const runTask = (given: usize): void => {
    const made = task.lock();
    let x: () => void;
    try {
      const old = made.unsynchronizedValue;
      made.unsynchronizedValue = null as (() => void) | null;
      x = old!;
    } finally {
      made.drop();
    }
    const task2: () => void = x;
    task2();
    using made2 = result.lock();
    made2.unsynchronizedValue = true;
  };
  let meanwhile2: (() => void) | null = meanwhile;
  let otherResult: true | null = null as true | null;
  forEachParallelWhile(caches, 1, 1, 1, runTask, () => {
    const old = meanwhile2;
    meanwhile2 = null as (() => void) | null;
    let x: true | null;
    if (old !== null) {
      old();
      x = true;
    } else {
      x = null;
    }
    otherResult = x;
  });
  const made = result.lock();
  let x: true | null;
  try {
    const old = made.unsynchronizedValue;
    made.unsynchronizedValue = null;
    x = old;
  } finally {
    made.drop();
  }
  return [x!, otherResult!];
}

export function wakeIdleRegionThreads(): void {
  if (dedicatedPool() === null) {
    makeOnce(POOL, 0, () => {
      create();
      return true;
    });
    catchUp();
  }
}
