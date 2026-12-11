// One Map for all threads, with every lookup under one Lock and a little work between lookups.
import { count, measure, newLock, parallel, scale } from "./harness.mjs";

const cache = new Map();
const lock = newLock();

const lookUp = key => lock.hold(() => cache.getOrInsertComputed(key, key => ({ seed: key * 3 })));

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 100_000 * scale; job += count) {
      let hash = lookUp(job % 10_007).seed;
      for (let i = 0; i < 500; i++) hash = ((hash << 5) ^ (hash >> 3) ^ i) & 0xffffff;
      sum += hash;
    }
    return sum;
  }),
);
