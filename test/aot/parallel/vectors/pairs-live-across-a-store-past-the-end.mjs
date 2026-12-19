// Two numbers share a register while a store past the end of a view over a resizable buffer calls the runtime.
// STATISTIC on x64: LoopsWithLanes = 1
function filter(out, n, x, y) {
  let left = 0.5;
  let right = 1.5;
  for (let i = 0; i < n; i++) {
    left = ((left * x + y) * x - y) * x + y;
    right = ((right * x + y) * x - y) * x + y;
    out[i * 3] = left;
  }
  console.log(left, right, out.join());
}
for (const n of [2, 5, 30].map(Number))
  filter(new Float64Array(new ArrayBuffer(80, { maxByteLength: 800 })), n | 0, n / 40, n / 7);
