// One Map for all threads. Nearly every lookup hits, and only a miss takes the lock.
import { count, measure, newLock, parallel, scale } from "./harness.mjs";

const cache = new Map();
const lock = newLock();
const keys = Array.from({ length: 10_007 }, (_, i) => "key" + i);

const insert = key => lock.hold(() => cache.getOrInsert(key, { size: key.length }));

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let i = index; i < 8_000_000 * scale; i += count) {
      const key = keys[i % keys.length];
      sum += (cache.get(key) ?? insert(key)).size;
    }
    return sum;
  }),
);
