// The build makes a list, which gets fractions among its texts. The lower half of some looks like the address of a node.
import { work } from "./dropped.mjs";

const samples = Array.from({ length: 200_000 }, () => null);
// So much that a look only reads what has been written to.
const tree = depth => ({ tags: [depth], below: depth ? [tree(depth - 1), tree(depth - 1)] : [] });
const a = tree(14);
const b = tree(14);
const c = tree(14);

// A stale word could only keep one of them.
const chains = [];
function newChain() {
  let last = { before: null, after: null, n: 0 };
  for (let n = 0; n < 20_000; n++) last = last.after = { before: last, after: null, n };
  return last;
}
function step() {
  if (chains.push(newChain()) < 30) return void setTimeout(step, 1);
  for (let n = 0; n < samples.length; n++) samples[n] = n % 8 ? 1 + n * 21_464 * Number.EPSILON : "none";
  console.log(chains.findLastIndex(last => last.before.after.n > 0));
  chains.fill(null);
  setInterval(work, 400);
  setTimeout(() => console.log(JSON.stringify([a, b, c, samples])), 1e6);
}
setTimeout(step, 1);
