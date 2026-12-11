// Three threads append to the same lists while two read them and one collects. Every record is whole, alive and in its pusher's order.
// Env: BUN_JSC_useJSThreads=1
import { heapStats } from "bun:jsc";
import assert from "node:assert";

const pushers = 3;

function race(numberOfLists, turns) {
  const lists = Array.from({ length: numberOfLists }, () => []);
  const state = new Int32Array(new SharedArrayBuffer(8));
  const isRunning = () => Atomics.load(state, 0) < pushers;

  function check(list) {
    const next = new Int32Array(pushers);
    for (const { id, n, box } of list) assert.ok(n === next[id]++ && box[0] === `${id}:${n}`);
    const last = list.at(-1);
    if (last) assert.strictEqual(last.box[0], `${last.id}:${last.n}`);
    return next;
  }

  const threads = [];
  for (let id = 0; id < pushers; id++) {
    threads.push(new Thread(() => {
      for (let at = 0; at < lists.length; at++) {
        // Keeps the pushers on one list.
        if (Atomics.add(state, 1, 1) % pushers === pushers - 1) Atomics.notify(state, 1);
        for (let seen; (seen = Atomics.load(state, 1)) < (at + 1) * pushers; ) Atomics.wait(state, 1, seen);
        for (let n = 0; n < turns; n++) lists[at].push({ id, n, box: [`${id}:${n}`] });
      }
      Atomics.add(state, 0, 1);
    }));
  }
  for (let reader = 0; reader < 2; reader++) {
    threads.push(new Thread(() => {
      while (isRunning()) check(lists[Math.max(0, Math.floor(Atomics.load(state, 1) / pushers) - 1)]);
    }));
  }
  for (let collections = 0; isRunning(); collections++) Bun.gc(collections % 4 === 0);
  for (const thread of threads) thread.join();

  Bun.gc(true);
  const objects = heapStats().objectTypeCounts.Object;
  for (const list of lists) assert.ok(check(list).every(count => count === turns));
  if (Bun.isStandaloneExecutable) assert.ok(objects < numberOfLists * turns, "the records lie in their lists");
}

race(60, 300);
race(1, 20000);
