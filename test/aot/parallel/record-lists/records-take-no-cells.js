// Small literals that only lie in lists take no cells of their own, and what their fields hold survives collections.
import { heapStats } from "bun:jsc";
import assert from "node:assert";

function cells() {
  Bun.gc(true);
  return heapStats().objectCount;
}

class Queue {
  #entries = [];
  get size() {
    return this.#entries.length;
  }
  add(entry) {
    this.#entries.push(entry);
  }
  take() {
    return this.#entries.pop();
  }
}

const count = 20000;
const nodes = Array.from({ length: 10 }, (_, id) => ({ id, edges: [] }));
const queue = new Queue();
const before = cells();
for (let i = 0; i < count; i++) {
  nodes[i % 10].edges.push({ to: nodes[(i * 7) % 10], cost: i });
  queue.add({ x: i, y: i / 2, isOdd: i % 2 === 1 });
}
if (Bun.isStandaloneExecutable) assert.ok(cells() - before < count / 2);

let sum = 0;
for (const node of nodes) for (const { to, cost } of node.edges) sum += cost + to.id;
assert.strictEqual(sum, (count * (count - 1)) / 2 + count * 4.5);
while (queue.size) {
  const { x, y, isOdd } = queue.take();
  assert.ok(x === queue.size && y === x / 2 && isOdd === (x % 2 === 1));
}

for (const length of [3, 3000]) {
  const old = [];
  for (let i = 0; i < length; i++) old.push({ at: i, text: "", box: [0] });
  Bun.gc(true);
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < old.length; i++) old[i] = { at: old[i].at, text: `${round}:${i}`, box: [i + round] };
    old.pop();
    old.push({ at: length - 1, text: `${round}:${length - 1}`, box: [length - 1 + round] });
    Bun.gc(false);
    for (let i = 0; i < 20000; i++) globalThis.litter = [`${i}-${round}`];
    for (const { at, text, box } of old) assert.ok(text === `${round}:${at}` && box[0] === at + round);
  }
}
