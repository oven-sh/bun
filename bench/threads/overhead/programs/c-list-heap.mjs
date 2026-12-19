import { parallelFor } from "./lib/parallel.mjs";
const heaps = [[], [], []];
function add(h, v) {
  let i = h.length;
  h.push(v);
  while (i > 0) {
    const up = (i - 1) >> 1;
    if (h[up] <= v) break;
    h[i] = h[up];
    i = up;
  }
  h[i] = v;
}
parallelFor(3, t => {
  let s = t + 1;
  for (let i = 0; i < 1000000; i++) add(heaps[t], (s = (s * 75 + 74) % 65537));
});
console.log(heaps[1][0], heaps[2][999]);
