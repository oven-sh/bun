import { measure } from "./harness.ts";

function multiply(a: Float64Array, b: Float64Array, c: Float64Array, n: u16): void {
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < n; k++) {
      const x = a[i * n + k];
      for (let j = 0; j < n; j++) c[i * n + j] += x * b[k * n + j];
    }
  }
}

measure(6, () => {
  const n = 480;
  const a = new Float64Array(n * n), b = new Float64Array(n * n), c = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) {
    a[i] = i % 7;
    b[i] = i % 11;
  }
  multiply(a, b, c, n);
  return c[n * 3 + 5] + c[n * n - 1];
});
