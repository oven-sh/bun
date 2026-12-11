// Spawning that one core cannot keep up with: `size` short tasks, in rounds that each need the result of the last.
// A round is 64 tasks of 10 us from one parent, or a tree of forks with 1024 leaves of 2 us.
import { option, size, startClock, stopClock } from "./lib/harness.mjs";
import { churn, mix } from "./lib/text.mjs";
import { needThreads, threadPerItem } from "./lib/threads.mjs";

function tree(seed, leaves) {
  if (leaves === 1) return churn(seed, 1200);
  if (VARIANT === "serial") return mix(tree(seed, leaves >> 1), tree(seed ^ leaves, leaves >> 1) >> 1);
  const left = new Thread(tree, seed, leaves >> 1);
  const right = tree(seed ^ leaves, leaves >> 1);
  return mix(left.join(), right >> 1);
}

function flat(seed) {
  const task = i => churn(seed ^ i, 6000);
  const results = VARIANT === "serial" ? Array.from({ length: 64 }, (_, i) => task(i)) : threadPerItem(64, task);
  return results.reduce((hash, result) => mix(hash, result), seed);
}

if (VARIANT === "threads" && option === "tree") needThreads(1023);
startClock();
let seed = 1;
if (option === "tree") for (let round = 0; round < size >> 10; round++) seed = tree(seed, 1024);
else for (let round = 0; round < size >> 6; round++) seed = flat(seed);
stopClock(() => seed);
