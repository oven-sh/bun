import { distance, makeText } from "./lib/work.mjs";
import { parallelFor } from "./lib/parallel.mjs";
const cache = new Map(),
  lock = new Lock(),
  keys = Array.from({ length: 3000 }, (_, i) => makeText(6, i));
function memoized(key) {
  let hit;
  lock.hold(() => {
    hit = cache.get(key);
  });
  if (hit) return hit;
  const value = { key, distance: distance(key, keys[0]) };
  lock.hold(() => {
    cache.set(key, value);
  });
  return value;
}
const sums = new Array(30).fill(0);
parallelFor(30, t => {
  for (let i = 0; i < 10000; i++) sums[t] += memoized(keys[t * 100 + (i % 100)]).distance;
});
console.log(sums.reduce((a, b) => a + b));
