import { parallelFor } from "./lib/parallel.mjs";
const vec = i => Array.from({ length: 4 + (i < 0) }, (_, k) => ((i * 31 + k) % 17) + 0.5),
  points = Array.from({ length: 2000 }, (_, i) => vec(i)),
  centers = Array.from({ length: 500 }, (_, i) => vec(i * 3)),
  best = new Array(2000).fill(0.5);
function distance(a, b) {
  let d = 0;
  for (let k = 0; k < a.length; k++) d += (a[k] - b[k]) * (a[k] - b[k]);
  return d;
}
for (let r = 0; r < 10; r++) {
  parallelFor(2000, i => {
    let least = 1e9;
    for (const c of centers) least = Math.min(least, distance(points[i], c));
    best[i] = least;
  });
  for (const c of centers) c[0] += 0.25;
}
console.log(best[9]);
