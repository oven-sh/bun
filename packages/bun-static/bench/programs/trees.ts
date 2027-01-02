// binary-trees: short-lived trees beside a long-lived one.
class Tree {
  constructor(
    public left: Tree | null,
    public right: Tree | null,
  ) {}
}

function build(depth: number): Tree {
  return depth === 0 ? new Tree(null, null) : new Tree(build(depth - 1), build(depth - 1));
}

function count(tree: Tree): number {
  return tree.left === null ? 1 : 1 + count(tree.left) + count(tree.right!);
}

function main(max: number) {
  console.log(count(build(max + 1)));
  const longLived = build(max);
  for (let depth = 4; depth <= max; depth += 4) {
    let total = 0;
    for (let i = 0; i < 1 << (max - depth + 4); i++) total += count(build(depth));
    console.log(depth, total);
  }
  console.log(count(longLived));
}

main(Number(process.argv[2]));
