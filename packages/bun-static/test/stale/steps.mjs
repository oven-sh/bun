// Each case walks along a queue that grows. Nothing of the program refers to the nodes that it has passed.
import { readFileSync } from "node:fs";

const COUNT = 4e6;
const grow = node => (node.next = { next: null });
function* after(node) {
  for (;;) yield (node = grow(node));
}
function* from(first) {
  yield first;
  for (let node = first; ;) yield (node = grow(node));
}
class Nodes extends Iterator {
  last = { next: null };
  next() {
    return { value: (this.last = grow(this.last)), done: false };
  }
}
function walk(nodes) {
  let count = 0;
  for (const _ of nodes) if (++count > COUNT) break;
}
const mapped = () => new Nodes().map(node => node);
const cases = {
  argument() {
    let count = 0;
    for (const _ of after({ next: null })) if (++count > COUNT) break;
  },
  earlierYield() {
    let count = 0;
    for (const _ of from({ next: null })) if (++count > COUNT) break;
  },
  firstByHand() {
    const nodes = mapped();
    (nodes.next(), walk(nodes));
  },
  dropped: () => walk(new Nodes().drop(1)),
  droppedFromHelper: () => walk(mapped().drop(1)),
  reduced() {
    const nodes = new Nodes();
    let count = 0;
    Iterator.prototype.reduce.call({ next: () => (++count > COUNT ? { done: true } : nodes.next()) }, () => 0);
  },
};

const peak = () => parseInt(readFileSync("/proc/self/status", "utf8").split("VmHWM:")[1]) >> 10;
if (!process.argv[2]) console.log(Object.keys(cases).join());
else (cases[process.argv[2]](), console.log(peak()));
