// `size` queries over a graph of objects, the declarations of VS Code: the shortest paths from one to all that it depends on.
// Each Worker has a copy of the graph.
import { readFileSync } from "node:fs";
import { counter, input, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { pop, push } from "./lib/heap.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { threadPerCore } from "./lib/threads.mjs";

function readGraph() {
  const ints = new Int32Array(new Uint8Array(readFileSync(input("graph.bin"))).buffer);
  const nodes = Array.from({ length: ints[0] }, (_, id) => ({ id, edges: [] }));
  const edges = ints.subarray(nodes.length + 2);
  for (const node of nodes)
    for (let i = ints[node.id + 1]; i < ints[node.id + 2]; i += 2)
      node.edges.push({ to: nodes[edges[i]], cost: edges[i + 1] });
  return nodes;
}

const nodes = VARIANT === "workers" && Bun.isMainThread ? [] : readGraph();

function work(next) {
  const distances = new Int32Array(nodes.length);
  let total = 0;
  for (let query; (query = next()) < size;) {
    const from = nodes[(query * 7919) % nodes.length];
    const heap = [{ node: from, distance: 1 }];
    const seen = [from.id];
    distances[from.id] = 1;
    while (heap.length > 0) {
      const top = pop(heap);
      if (top.distance > distances[top.node.id]) continue;
      total += top.distance;
      for (const { to, cost } of top.node.edges) {
        const old = distances[to.id];
        const distance = top.distance + cost;
        if (old === 0) seen.push(to.id);
        else if (old <= distance) continue;
        distances[to.id] = distance;
        push(heap, { node: to, distance });
      }
    }
    for (const id of seen) distances[id] = 0;
  }
  return total;
}

let totals;
if (VARIANT === "workers") {
  const pool = await startPool(next => work(() => Atomics.add(next, 0, 1)));
  startClock();
  totals = await Promise.all(pool.each(sharedInts(1)));
} else {
  startClock();
  totals = VARIANT === "serial" ? [work(counter())] : threadPerCore(work).map(thread => thread.join());
}
stopClock(() => sum(totals));
