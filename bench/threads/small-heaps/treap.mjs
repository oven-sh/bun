// Inserts into a persistent tree. Each thread has a few hundred kilobytes that live for a while.
import { Random, mix, run } from "./common.mjs";

class Node {
  constructor(key, rank, left, right) {
    this.key = key;
    this.rank = rank;
    this.left = left;
    this.right = right;
  }
}
function insert(t, key, rank) {
  if (t === null) return new Node(key, rank, null, null);
  if (key < t.key) {
    const l = insert(t.left, key, rank);
    if (l.rank > t.rank) return new Node(l.key, l.rank, l.left, new Node(t.key, t.rank, l.right, t.right));
    return new Node(t.key, t.rank, l, t.right);
  }
  const r = insert(t.right, key, rank);
  if (r.rank > t.rank) return new Node(r.key, r.rank, new Node(t.key, t.rank, t.left, r.left), r.right);
  return new Node(t.key, t.rank, t.left, r);
}
const fold = (t, hash) => (t === null ? hash : fold(t.right, mix(fold(t.left, hash), t.key)));
run(500, job => {
  const random = new Random(job);
  let tree = null;
  for (let i = 0; i < 10000; i++) tree = insert(tree, random.below(1000000), random.below(1000000));
  return fold(tree, 0);
});
