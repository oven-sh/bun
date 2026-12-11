// A task for each of `size` identifiers, which finds a spelling suggestion. The number of candidates sets the grain.
import { lines, option, size, startClock, stopClock } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { mix, suggest } from "./lib/text.mjs";
import { threadPerCore, threadPerItem } from "./lib/threads.mjs";

const words = lines("words.txt");
const candidates = parseInt(option);
const task = i => suggest(words, (i * 7919) % words.length, candidates);
const finish = results => stopClock(() => results.reduce((hash, r) => mix(mix(hash, r.index), r.distance), 0));

if (VARIANT === "serial") {
  startClock();
  finish(Array.from({ length: size }, (_, i) => task(i)));
} else if (VARIANT === "workers") {
  // No message for an item: the counter and the results are in shared memory.
  const pool = await startPool(({ next, results }) => {
    for (let i; (i = Atomics.add(next, 0, 1)) < size;) {
      const { index, distance } = task(i);
      results[2 * i] = index;
      results[2 * i + 1] = distance;
    }
  });
  startClock();
  const results = sharedInts(2 * size);
  await Promise.all(pool.each({ next: sharedInts(1), results }));
  stopClock(() => results.reduce((hash, value) => mix(hash, value), 0));
} else if (option.endsWith(",pooled")) {
  startClock();
  const results = new Array(size).fill(null);
  const threads = threadPerCore(next => {
    for (let i; (i = next()) < size;) results[i] = task(i);
  });
  for (const thread of threads) thread.join();
  finish(results);
} else {
  startClock();
  finish(threadPerItem(size, task));
}
