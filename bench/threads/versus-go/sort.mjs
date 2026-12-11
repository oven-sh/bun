// Recursive fork-join: a merge sort of `size` lines of source code that forks down to 4096 lines.
import { cores, lines, read, size, startClock, stopClock } from "./lib/harness.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { hashOf, mix } from "./lib/text.mjs";
import { needThreads } from "./lib/threads.mjs";

const items = [];
for (const path of lines("files.txt")) {
  for (const line of read(path).split("\n")) if (items.length < size) items.push(line);
  if (items.length === size) break;
}

/** Both arrays hold the same items in the range. Leaves them sorted in `to`. */
function mergeSort(from, to, low, high) {
  if (high - low < 2) return;
  const middle = (low + high) >> 1;
  if (VARIANT === "threads" && high - low > 4096) {
    const left = new Thread(mergeSort, to, from, low, middle);
    mergeSort(to, from, middle, high);
    left.join();
  } else {
    mergeSort(to, from, low, middle);
    mergeSort(to, from, middle, high);
  }
  for (let i = low, j = middle, k = low; k < high; k++)
    to[k] = j === high || (i < middle && from[i] <= from[j]) ? from[i++] : from[j++];
}

if (VARIANT === "workers") {
  // Every Worker has all the lines, and they sort line numbers in shared memory.
  const merge = (from, to, low, high) => {
    const middle = (low + high) >> 1;
    for (let i = low, j = middle, k = low; k < high; k++)
      to[k] = j === high || (i < middle && items[from[i]] <= items[from[j]]) ? from[i++] : from[j++];
  };
  const sort = (from, to, low, high) => {
    if (high - low < 2) return;
    sort(to, from, low, (low + high) >> 1);
    sort(to, from, (low + high) >> 1, high);
    merge(from, to, low, high);
  };
  const pool = await startPool(({ isLeaf, from, to, low, high }) => {
    if (isLeaf) sort(from, to, low, high);
    else merge(from, to, low, high);
  });
  const sortInPool = async (from, to, low, high) => {
    const middle = (low + high) >> 1;
    const isLeaf = high - low <= Math.ceil(size / cores);
    if (!isLeaf) await Promise.all([sortInPool(to, from, low, middle), sortInPool(to, from, middle, high)]);
    await pool.run({ isLeaf, from, to, low, high });
  };
  startClock();
  const from = sharedInts(size);
  const order = sharedInts(size);
  for (let i = 0; i < size; i++) from[i] = order[i] = i;
  await sortInPool(from, order, 0, size);
  stopClock(() => order.reduce((hash, i) => mix(hash, hashOf(items[i])), 0));
} else {
  if (VARIANT === "threads") needThreads(Math.ceil(size / 2048));
  startClock();
  mergeSort(items.slice(), items, 0, size);
  stopClock(() => items.reduce((hash, line) => mix(hash, hashOf(line)), 0));
}
