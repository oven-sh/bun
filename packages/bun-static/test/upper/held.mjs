// Keeps about so many megabytes of one kind, then reads all of it.
const [kind, megabytes] = [process.argv[2], +process.argv[3]];

class Node {
  constructor(n, next) {
    this.n = n;
    this.half = n / 2;
    this.name = "node " + n;
    this.items = [n, n + 0.5];
    this.next = next;
  }
}

function nodes() {
  const heads = new Map();
  for (let n = 0; n < megabytes * 10_000; n++) heads.set(n >> 10, new Node(n, heads.get(n >> 10)));
  let count = 0;
  for (let at of heads.values())
    for (; at; at = at.next) if (at.name === "node " + at.n && at.items[1] === 2 * at.half + 0.5) count++;
  return count / 10_000;
}

function lists() {
  const all = [];
  for (let n = 0; n < megabytes * 16; n++) all.push(new Array(8000).fill(n + 0.5));
  // Long lists of arguments, deep in a recursion, do not count as what fills the heap.
  const descend = (depth, ...rest) => (depth ? 0 * descend(depth - 1, ...(depth < 9 ? all[0] : rest)) : rest.length);
  return all.filter((list, n) => list[n % 8000] === n + 0.5).length / 16 + descend(5000);
}

function texts() {
  const [all, filler] = [[], "abcdefghij".repeat(400)];
  for (let n = 0; n < megabytes * 256; n++) all.push((n + filler + n).toUpperCase());
  return all.filter((text, n) => parseInt(text) === n && text.endsWith("J" + n)).length / 256;
}

console.log(kind === "nodes" ? nodes() : kind === "lists" ? lists() : texts());
