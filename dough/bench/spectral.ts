import { measure } from "./harness.ts";

function entry(i: u16, j: u16): number {
  return 1 / ((((i + j) * (i + j + 1)) >> 1) + i + 1);
}

function times(v: Float64Array, out: Float64Array, isTurned: boolean): void {
  for (let i = 0; i < out.length; i++) {
    let sum = 0.0;
    for (let j = 0; j < v.length; j++) sum += (isTurned ? entry(j, i) : entry(i, j)) * v[j];
    out[i] = sum;
  }
}

measure(6, () => {
  const n = 1200;
  const u = new Float64Array(n).fill(1), v = new Float64Array(n), between = new Float64Array(n);
  for (let i = 0; i < 10; i++) {
    times(u, between, false);
    times(between, v, true);
    times(v, between, false);
    times(between, u, true);
  }
  let vBv = 0.0, vv = 0.0;
  for (let i = 0; i < n; i++) {
    vBv += u[i] * v[i];
    vv += v[i] * v[i];
  }
  return Math.floor(Math.sqrt(vBv / vv) * 1e9);
});
