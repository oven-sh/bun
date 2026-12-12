import { idioms } from "./idioms.js";
import { work } from "./work.js";

const lock = new Lock();
const changed = new Condition();
const shared = { started: 0, results: [], counts: new Map() };

function run(id) {
  Atomics.add(shared, "started", 1);
  const result = work();
  for (let i = 0; i < 20_000; i++) {
    const key = `key ${i % 5000}`;
    lock.hold(() => shared.counts.set(key, (shared.counts.get(key) ?? 0) + id));
  }
  lock.hold(() => shared.results.push(result));
  changed.notify();
  return { id };
}

const threads = Array.from({ length: 3 }, (_, id) => new Thread(run, id));
run(threads.length);
lock.hold(() => {
  while (shared.results.length <= threads.length) changed.wait(lock);
});
changed.notifyAll();
let sum = 0;
for (const thread of threads) sum += thread.join().id;
Bun.gc(true);
for (let i = 0; i < 200; i++) sum += new Thread(() => shared.counts.get(`key ${i}`)).join();
if (process.argv[2] === "idioms") sum += await new Thread(idioms).asyncJoin();
console.log(JSON.stringify({ sum, counts: [...shared.counts].length }));
process.exit(0);
