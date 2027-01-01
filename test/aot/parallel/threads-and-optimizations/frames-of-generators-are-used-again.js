// A frame is made with its thread's tag, and is used again all the same. The tree has 2047 generators.
// Env: BUN_JSC_useJSThreads=1
import { heapStats } from "bun:jsc";
function* tree(depth) {
  if (depth > 0) {
    for (const value of tree(depth - 1)) yield value;
    for (const value of tree(depth - 1)) yield value;
  } else yield 1;
}
function countLeaves(depth) {
  let sum = 0;
  for (const value of tree(depth)) sum += value;
  return sum;
}
new Thread(() => {}).join();
countLeaves(5);
Bun.gc(true);
console.log(countLeaves(10));
const frames = Object.entries(heapStats().objectTypeCounts).find(([name]) => name.endsWith("SavedFrame"));
console.log(!frames || frames[1] < 1500);
