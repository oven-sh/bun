import { parallelFor } from "./lib/parallel.mjs";
const n = 700;
let from = new Float64Array(n * n),
  to = new Float64Array(n * n);
for (let i = 0; i < from.length; i++) from[i] = i % 17;
for (let step = 0; step < 40; step++) {
  parallelFor(n - 2, row => {
    for (let i = (row + 1) * n + 1, end = i + n - 2; i < end; i++)
      to[i] = (from[i - 1] + from[i + 1] + from[i - n] + from[i + n]) / 4;
  });
  [from, to] = [to, from];
}
console.log(from[n * 9 + 9]);
