// default
import { check, peak, zero } from "./common.js";

// Each turn makes 25 MB that only the collector can free. Two of them must not be on the heap at once.
const grow = (depth, shared) => (depth ? { left: grow(depth - 1, shared), right: grow(depth - 1, shared) } : shared);
const count = (tree, shared) => (tree === shared ? 1 : count(tree.left, shared) + count(tree.right, shared));
function turn(depth) {
  const shared = grow(1, null);
  return count(grow(depth, shared), shared);
}
const before = peak();
for (let n = zero; n < 12; n++) check("its leaves", turn(21 + zero) === 2 ** 21);
check("the peak, " + peak(), peak() - before < 36);
console.log("done");
