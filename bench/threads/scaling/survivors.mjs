// Allocates small objects, a quarter of which live through several collections. Two million are alive, over all threads.
import { count, measure, parallel, scale } from "./harness.mjs";

const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const size = tree => (tree.left ? 1 + size(tree.left) + size(tree.right) : 1);

measure(() =>
  parallel(index => {
    const kept = Array.from({ length: Math.ceil(16384 / count) }, () => build(0));
    let sum = 0;
    for (let job = index, i = 0; job < 96_000 * scale; job += count, i++) {
      const tree = build(6);
      sum += size(tree);
      if (i % 4 === 0) kept[(i >> 2) % kept.length] = tree;
    }
    return kept.every(size) ? sum : 0;
  }),
);
