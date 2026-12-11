// Compiled ahead of time and traced by generate.ts. A program with threads has
// its own copies of much of the runtime, and is collected by its own threads.
import { index, load, summarize } from "./fixture.js";

const lock = new Lock();
const changed = new Condition();
const counters = { next: 0 };
const results = new Map();
const finished = [];

function work(count) {
  for (let job; (job = Atomics.add(counters, "next", 1)) < count;) {
    const items = load(Array.from({ length: 4000 }, (_, id) => `${id} Item-${(id * 7919) % 4000}`).join("\n"));
    const summary = summarize(items, index(items));
    lock.hold(() => {
      results.set(job % 8, { items, summary });
      finished.push(job);
    });
    changed.notifyAll();
  }
}

const count = Number(process.env.ORDERFILE_JOBS);
const threads = Array.from({ length: 4 }, () => new Thread(work, count));
lock.hold(() => {
  while (finished.length < count) changed.wait(lock);
});
for (const thread of threads) thread.join();
console.log(new Thread(() => new Thread(() => results.size).join()).join());
