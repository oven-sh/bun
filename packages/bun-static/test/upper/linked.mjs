// A linked queue of so many nodes, behind so many megabytes of text. Any node that is kept by mistake keeps all later ones.
const [length, megabytes] = process.argv.slice(2).map(Number);
const bytes = Buffer.alloc(1 << 20, 97);
const texts = Array.from({ length: megabytes }, () => bytes.toString("latin1"));
// These fill the gaps.
const others = Array.from({ length: megabytes * 500 }, (_, n) => ({ n, next: null }));

function newQueue() {
  const head = { n: 0, next: null };
  return { head, tail: head };
}
function add(queue, count, takes) {
  for (let n = 0; n < count; n++) {
    queue.tail = queue.tail.next = { n, next: null };
    if (takes) queue.head = queue.head.next;
  }
}
const queue = newQueue();
add(queue, length, false);
const before = process.memoryUsage.rss();
add(queue, 2 * length + (megabytes + 500) * 2e4, true);
const grown = process.memoryUsage.rss() - before;
console.log(grown < before * 0.7 + 1e8 || grown / before, texts.length * 500 === others.length);
