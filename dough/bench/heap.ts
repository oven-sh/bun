import { measure } from "./harness.ts";

type Edge = { readonly to: u32; readonly cost: u32 };
type Entry = { readonly cost: u32; readonly node: u32 };

function push(heap: Entry[], e: Entry): void {
  let i = heap.length;
  heap.push(e);
  while (i > 0) {
    const parent = (i - 1) >>> 1;
    if (heap[parent].cost <= e.cost) break;
    heap[i] = heap[parent];
    i = parent;
  }
  heap[i] = e;
}

function pop(heap: Entry[]): Entry {
  const top = heap[0], last = heap.pop()!;
  if (heap.length === 0) return top;
  let i = 0;
  for (let child = 1; child < heap.length; child = 2 * i + 1) {
    if (child + 1 < heap.length && heap[child + 1].cost < heap[child].cost) child++;
    if (last.cost <= heap[child].cost) break;
    heap[i] = heap[child];
    i = child;
  }
  heap[i] = last;
  return top;
}

const n = 300000;
const edges: Edge[][] = [];
let x: i32 = 1;
for (let i = 0; i < n; i++) {
  const list: Edge[] = [{ to: (i + 1) % n, cost: 1000 }];
  for (let k = 0; k < 5; k++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    list.push({ to: (x >>> 8) % n, cost: ((x >>> 3) & 1023) + 1 });
  }
  edges.push(list);
}
measure(8, () => {
  const best = new Uint32Array(n).fill(0xffffffff);
  const heap: Entry[] = [{ cost: 0, node: 0 }];
  best[0] = 0;
  while (heap.length > 0) {
    const { cost, node } = pop(heap);
    if (cost > best[node]) continue;
    for (const e of edges[node]) {
      const total = (cost + e.cost) >>> 0;
      if (total >= best[e.to]) continue;
      best[e.to] = total;
      push(heap, { cost: total, node: e.to });
    }
  }
  let sum = 0;
  for (const cost of best) sum += cost;
  return sum;
});
