// A store to one field of a 16-byte object loses no store to the other, and a reader sees only whole objects, while the collector runs.
// Env: BUN_JSC_useJSThreads=1
// Under: --aot-testing=ShareEverything: every access takes its shared form
const pair = (left, right) => ({ left, right });
const build = depth => (depth ? pair(build(depth - 1), build(depth - 1)) : pair(null, null));
const size = tree => (tree.left ? 1 + size(tree.left) + size(tree.right) : 1);
const root = build(4);
const rounds = 40000;

function storeLeft() {
  let wrong = 0;
  for (let i = 0, mine = root.left; i < rounds; i++) {
    if (root.left !== mine) wrong++;
    root.left = mine = build(3);
  }
  return wrong;
}
function storeRight() {
  let wrong = 0;
  for (let i = 0, mine = root.right; i < rounds; i++) {
    if (root.right !== mine) wrong++;
    root.right = mine = build(3);
  }
  return wrong;
}
function read() {
  let wrong = 0;
  for (let i = 0; i < rounds; i++) if (size(root) !== 31) wrong++;
  return wrong;
}
const threads = [new Thread(storeLeft), new Thread(storeRight), new Thread(read), new Thread(read)];
for (let i = 0; i < 10; i++) Bun.gc(i % 2 === 0);
for (const thread of threads) console.log(thread.join());
console.log(size(root));
