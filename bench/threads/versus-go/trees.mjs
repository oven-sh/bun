// 16 tasks each return a binary tree of depth `size`. Then one thread walks them all.
import { elapsed, extra, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { startPool } from "./lib/pool.mjs";
import { threadPerItem } from "./lib/threads.mjs";

const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const count = tree => (tree.left ? 1 + count(tree.left) + count(tree.right) : 1);

let trees;
if (VARIANT === "serial") {
  startClock();
  trees = Array.from({ length: 16 }, () => build(size));
} else if (VARIANT === "workers") {
  // One byte for each node, in place of a structured clone.
  let at = 0;
  const encode = (tree, bytes) => {
    bytes[at++] = tree.left ? 1 : 0;
    return tree.left ? encode(tree.right, encode(tree.left, bytes)) : bytes;
  };
  const decode = bytes => (bytes[at++] ? { left: decode(bytes), right: decode(bytes) } : { left: null, right: null });
  const pool = await startPool(() => {
    at = 0;
    return encode(build(size), new Uint8Array(2 << size));
  });
  const task = async () => {
    const bytes = await pool.run(null, 16);
    at = 0;
    return decode(bytes);
  };
  startClock();
  trees = await Promise.all(Array.from({ length: 16 }, task));
} else {
  startClock();
  trees = threadPerItem(16, () => build(size));
}
extra.beforeWalk = elapsed();
const total = sum(trees.map(tree => count(tree)));
stopClock(() => total);
