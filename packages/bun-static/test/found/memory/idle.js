// default
import { check, zero } from "./common.js";

// Neither has garbage to find, so neither may take time in proportion to the heap.
function timed(f) {
  const start = performance.now();
  return (f(), performance.now() - start);
}
function tree(n, up) {
  const node = { n, up, left: null, right: null };
  if (n > 2) ((node.left = tree(n >> 1, node)), (node.right = tree(n >> 1, node)));
  return node;
}
const depths = new WeakMap();
function walk(node) {
  depths.set(node, node.up ? depths.get(node.up) + 1 : 0);
  if (node.n > 4000) (walk(node.left), walk(node.right));
}
let root;
const building = timed(() => (root = tree(8e6 + zero, null)));
check("a few keys in a large graph", timed(() => walk(root)) < building / 3);

const description = "x".repeat(1e5 + zero);
const symbols = timed(() => {
  for (let n = zero; n < 5e4; n++) check("a description", Symbol(description).description === description);
});
check("symbols that share a long description", symbols < building / 3 && depths.get(root.left.right) === 2);
console.log("done");
