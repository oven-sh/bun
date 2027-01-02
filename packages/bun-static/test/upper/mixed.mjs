// Each round uses many kinds of cells and keeps some, so that the heap passes any point in the middle of one.
class Tree {
  #weight;
  constructor(depth, name) {
    this.#weight = depth;
    this.name = name;
    this.left = depth > 0 && new Tree(depth - 1, name + "l");
    this.right = depth > 1 ? new Tree(depth - 2, name + "é☃") : true;
  }
  *names() {
    yield this.name;
    for (const child of [this.left, this.right]) if (child instanceof Tree) yield* child.names();
  }
  get weight() {
    return this.#weight + (this.left ? this.left.weight : 0);
  }
}

let hash = 0;
function add(text) {
  for (let n = 0; n < text.length; n++) hash = (hash * 31 + text.charCodeAt(n)) | 0;
}
const [kept, queue, byName, notes] = [[], [], new Map(), new WeakMap()];
for (let round = 0; round < 4000 * +process.argv[2]; round++) {
  const tree = new Tree(round % 7, "tree " + round);
  const names = [...tree.names()].sort();
  const text = names.join(" ");
  const counts = {};
  for (const word of text.split(" ")) counts[word] = (counts[word] ?? 0) + 1;
  const bytes = new Uint8Array(40).fill(round).subarray(round % 9);
  const describe = () => tree.weight + text.slice(round % 5, 90) + JSON.stringify(counts) + bytes[3];
  notes.set(tree, describe);
  byName.set(tree.name, tree);
  queue.push(tree);
  if (queue.length > 300) add(queue.shift().name.replace(/(\d)(\d)/g, "$2-$1"));
  kept.push(describe);
  add(kept[((round * 7919) % kept.length) >> 1]());
  add(notes.get(byName.get("tree " + (round >> 2)))());
  add(String(BigInt(hash) ** 5n));
}
console.log(hash);
