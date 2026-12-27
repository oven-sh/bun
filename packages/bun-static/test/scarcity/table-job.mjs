// The build makes a large table, which the program does not read.
const tree = depth => ({
  name: "level " + depth,
  tags: [depth],
  below: depth ? [tree(depth - 1), tree(depth - 1)] : [],
});
const a = tree(13);
const b = tree(13);
const c = tree(13);
const d = tree(13);
const e = tree(13);
const f = tree(13);
const blocks = [];
setTimeout(() => {
  while (blocks.length < 44) blocks.push(new Uint8Array(1 << 20).fill(1));
  setTimeout(() => console.log(JSON.stringify([a, b, c, d, e, f]), blocks[9][9]), 1e6);
  console.log(blocks.length);
}, 1);
