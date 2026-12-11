// The collector follows both fields of a 16-byte object, however it was made and whenever the field was stored.
// Under: --aot-testing=SlimEveryLayout: a program without threads has no slim layouts otherwise
const build = depth => (depth ? { left: build(depth - 1), right: build(depth - 1) } : { left: null, right: null });
const size = tree => (tree.left ? 1 + size(tree.left) + size(tree.right) : 1);

class Link {
  constructor(value, next) {
    this.value = value | 0;
    this.next = next;
  }
  get last() {
    return this.next === undefined;
  }
  sum() {
    let sum = 0;
    for (let link = this; link; link = link.next) sum += link.value;
    return sum;
  }
}

function Word(text, rest) {
  this.text = text;
  this.rest = rest;
}

const tree = build(12);
let links = undefined;
let words = null;
for (let i = 0; i < 2000; i++) {
  links = new Link(-2147483648 + (i % 8), links);
  words = new Word("word " + i, words);
}
for (let round = 0; round < 20; round++) {
  // New objects that only old ones hold.
  tree.right.right = build(10);
  tree.left.left = build(10);
  links.next = new Link(round, links.next);
  Bun.gc(round % 4 === 0);
  size(build(13));
}
let length = 0;
for (let word = words; word; word = word.rest) length += word.text.length;
console.log(size(tree), links.sum(), links.last, links instanceof Link, length, words instanceof Word);

// The only reference is one that was read before its holder died.
function detach() {
  const right = build(8).right;
  for (let i = 0; i < 20; i++) size(build(12));
  Bun.gc(true);
  size(build(12));
  return size(right);
}
console.log(detach());

try {
  for (let node = tree; ; node = node.right) length++;
} catch (error) {
  console.log(error.name, length);
}
