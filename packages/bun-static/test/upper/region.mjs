// The argument shifts the chunks of a region by so many pages.
import { region } from "../../index.ts";
const padding = Array.from({ length: +process.argv[2] }, (_, n) => new Array(1000).fill(n));
const tree = depth => (depth ? { left: tree(depth - 1), right: tree(depth - 1) } : { left: null, right: null });
const count = node => (node.left ? 1 + count(node.left) + count(node.right) : 1);
console.log(
  region(() => count(tree(16))),
  padding.length >= 0,
);
