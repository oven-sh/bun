import { parallelFor } from "./lib/parallel.mjs";
const data = Array.from({ length: 100000 }, (_, i) => i & 255),
  sums = new Array(300).fill(0);
for (let r = 0; r < 4; r++) {
  parallelFor(300, t => {
    let s = 0;
    for (const v of data) s += v;
    sums[t] = s;
  });
  data.push(r);
}
console.log(sums[7]);
