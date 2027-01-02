import { peak } from "./peak.mjs";

// Each object of a nearly full heap is written to between two collections.
const ring = [];
let chain = null;
while (peak() < 0.85 * process.env.BUN_STATIC_MEMORY_MB)
  for (let n = 0; n < 1e5; n++) ring[0] = chain = { next: chain, other: null };
for (let round = 0; round < 3; round++) {
  const other = { next: null, other: chain };
  for (let o = chain; o; o = o.next) o.other = other;
  for (let n = 0; n < 1e7; n++) ring[n & 7] = ring[8] = { next: null, other };
}
console.log(chain.other === ring[8].other, peak());
