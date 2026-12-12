// The game of life on a sparse board. Maps and sets that grow and are dropped.
import { Random, run } from "./common.mjs";

const around = [-1025, -1024, -1023, -1, 1, 1023, 1024, 1025];
run(400, job => {
  const random = new Random(job);
  let alive = new Set();
  for (let i = 0; i < 1500; i++) alive.add((100 + random.below(64)) * 1024 + 100 + random.below(64));
  for (let step = 0; step < 16; step++) {
    const counts = new Map();
    for (const cell of alive) for (const d of around) counts.set(cell + d, (counts.get(cell + d) ?? 0) + 1);
    const next = new Set();
    for (const [cell, count] of counts) if (count === 3 || (count === 2 && alive.has(cell))) next.add(cell);
    alive = next;
  }
  return alive.size;
});
