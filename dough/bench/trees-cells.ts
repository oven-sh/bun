import { measure } from "./harness.ts";

class Tree {
  constructor(
    readonly left: Tree | null,
    readonly right: Tree | null,
  ) {}
}

function build(depth: i32): Tree {
  return depth === 0 ? new Tree(null, null) : new Tree(build(depth - 1), build(depth - 1));
}

function count(t: Tree): int {
  return t.left === null || t.right === null ? 1 : 1 + count(t.left) + count(t.right);
}

measure(6, () => {
  const lasting = build(18);
  let total = 0;
  for (let depth = 4; depth <= 16; depth += 4) for (let i = 1 << (20 - depth); i > 0; i--) total += count(build(depth));
  return total + count(lasting);
});
