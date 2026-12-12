import { parallelFor } from "./lib/parallel.mjs";
const n = 100000,
  make = () => Array.from({ length: n }, (_, i) => i + 0.5),
  p = make(),
  v = make();
function step(p, v, from, to) {
  for (let i = from; i < to; i++) {
    v[i] -= p[i] * 0.01;
    p[i] += v[i] * 0.01;
  }
}
parallelFor(10, t => {
  for (let r = 0; r < 500; r++) step(p, v, t * 10000, t * 10000 + 10000);
});
console.log(p[77], v[99999]);
