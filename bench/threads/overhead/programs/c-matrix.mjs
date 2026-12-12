import { random } from "./lib/work.mjs";
import { parallelFor } from "./lib/parallel.mjs";
const n = 200,
  next = random(3),
  matrix = fill => Array.from({ length: n }, () => Array.from({ length: n }, fill));
function multiply(a, b) {
  const c = matrix(() => 0);
  parallelFor(n, i => {
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let k = 0; k < n; k++) sum += a[i][k] * b[k][j];
      c[i][j] = sum / n;
    }
  });
  return c;
}
let m = matrix(next);
const other = matrix(next);
for (let i = 0; i < 5; i++) m = multiply(m, other);
console.log(m[7][9]);
