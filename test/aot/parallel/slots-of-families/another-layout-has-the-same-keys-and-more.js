// The nodes and the borders are of one family by their keys, but no code gets both. The borders are also read off a value that nobody knows.
const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const count = tree => (tree.left ? 1 + count(tree.left) + count(tree.right) : 1);

const borders = { top: "-", left: "<", right: ">" };
const sidesOf = value => `${value.left}${value.right}`;
const unknown = [borders, JSON.parse(`{ "left": 1, "right": 2 }`), "text"];

const trees = [];
for (let depth = 0; depth < 14; depth++) {
  trees.push(build(depth));
  Bun.gc(depth % 4 === 0);
}
console.log(trees.map(tree => count(tree)).join(), unknown.map(value => sidesOf(value)).join());
