// Allocates small objects that die young.
import { count, measure, parallel, scale } from "./harness.mjs";

const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const size = tree => (tree.left ? 1 + size(tree.left) + size(tree.right) : 1);

measure(() =>
  parallel(index => {
    let sum = 0;
    for (let job = index; job < 2400 * scale; job += count) sum += size(build(12));
    return sum;
  }),
);
