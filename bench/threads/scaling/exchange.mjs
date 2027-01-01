// Each thread allocates small objects that the next one reads. Nobody waits: a reader takes whichever tree is there.
import { count, measure, parallel, scale } from "./harness.mjs";

const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const size = tree => (tree.left ? 1 + size(tree.left) + size(tree.right) : 1);
const mailboxes = Array.from({ length: count }, () => ({ tree: build(9) }));

measure(() =>
  parallel(index => {
    const inbox = mailboxes[index];
    const outbox = mailboxes[(index + 1) % count];
    let sum = 0;
    for (let job = index; job < 16_000 * scale; job += count) {
      outbox.tree = build(9);
      sum += size(inbox.tree);
    }
    return sum;
  }),
);
