import { parallelFor } from "./lib/parallel.mjs";
const n = 100000,
  x = Array.from({ length: n }, (_, i) => i + 0.5),
  y = Array.from({ length: n }, (_, i) => i + 0.25);
function saxpy(a, x, y, from, to) {
  for (let i = from; i < to; i++) y[i] = a * x[i] + y[i];
}
parallelFor(10, t => {
  for (let r = 0; r < 500; r++) {
    saxpy(0.001, x, y, t * 10000, t * 10000 + 10000);
    saxpy(-0.001, y, x, t * 10000, t * 10000 + 10000);
  }
});
console.log(x[77], y[99999]);
