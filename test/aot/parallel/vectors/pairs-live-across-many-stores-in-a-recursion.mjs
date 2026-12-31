// Two numbers share a register across twelve stores that may call the runtime. The frame has no place for each of them.
// STATISTIC on x64: LoopsWithLanes = 1
function filter(out, n, x, y, depth) {
  let left = 0.5;
  let right = 1.5;
  for (let i = 0; i < n; i++) {
    left = ((left * x + y) * x - y) * x + y;
    right = ((right * x + y) * x - y) * x + y;
    out[i * 24 + 1] = left;
    out[i * 24 + 3] = left;
    out[i * 24 + 5] = left;
    out[i * 24 + 7] = left;
    out[i * 24 + 9] = left;
    out[i * 24 + 11] = left;
    out[i * 24 + 13] = left;
    out[i * 24 + 15] = left;
    out[i * 24 + 17] = left;
    out[i * 24 + 19] = left;
    out[i * 24 + 21] = left;
    out[i * 24 + 23] = left;
  }
  return left + right * 3 + (depth > 0 ? filter(out, n, x, y, depth - 1) : 0);
}
for (const n of [1, 2].map(Number)) {
  const out = new Float64Array(new ArrayBuffer(368, { maxByteLength: 800 }));
  console.log(filter(out, n | 0, n / 4, n / 7, (n * 5000) | 0));
}
