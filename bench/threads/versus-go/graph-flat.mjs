// graph.mjs with the graph in one array of integers, which Workers can share too.
import { readFileSync } from "node:fs";
import { counter, input, size, startClock, stopClock, sum } from "./lib/harness.mjs";
import { pop, push } from "./lib/heap.mjs";
import { sharedInts, startPool } from "./lib/pool.mjs";
import { threadPerCore } from "./lib/threads.mjs";

function readGraph() {
  const bytes = readFileSync(input("graph.bin"));
  const ints = VARIANT === "workers" ? sharedInts(bytes.length / 4) : new Int32Array(bytes.length / 4);
  new Uint8Array(ints.buffer).set(bytes);
  return ints;
}

function work(buffer, next) {
  const ints = new Int32Array(buffer);
  const count = ints[0];
  const edges = ints.subarray(count + 2);
  const distances = new Int32Array(count);
  let total = 0;
  for (let query; (query = next()) < size;) {
    const from = (query * 7919) % count;
    const heap = [{ node: from, distance: 1 }];
    const seen = [from];
    distances[from] = 1;
    while (heap.length > 0) {
      const top = pop(heap);
      if (top.distance > distances[top.node]) continue;
      total += top.distance;
      for (let i = ints[top.node + 1]; i < ints[top.node + 2]; i += 2) {
        const to = edges[i];
        const old = distances[to];
        const distance = top.distance + edges[i + 1];
        if (old === 0) seen.push(to);
        else if (old <= distance) continue;
        distances[to] = distance;
        push(heap, { node: to, distance });
      }
    }
    for (const id of seen) distances[id] = 0;
  }
  return total;
}

let totals;
if (VARIANT === "workers") {
  const pool = await startPool(({ buffer, next }) => work(buffer, () => Atomics.add(next, 0, 1)));
  const { buffer } = readGraph();
  startClock();
  totals = await Promise.all(pool.each({ buffer, next: sharedInts(1) }));
} else {
  const { buffer } = readGraph();
  startClock();
  if (VARIANT === "serial") totals = [work(buffer, counter())];
  else totals = threadPerCore(next => work(buffer, next)).map(thread => thread.join());
}
stopClock(() => sum(totals));
