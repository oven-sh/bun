// Two numbers share a register in a loop whose rare comparison with a text needs a frame. Every stack check polls here.
// Env: BUN_JSC_forceTrapAwareStackChecks=1
// STATISTIC on x64: LoopsWithLanes = 1
function filter(n, x, y, limit, depth) {
  if (depth > 0) return filter(n, x, y, limit, depth - 1) + filter(n, y, x, limit, depth - 1);
  let left = 0.5;
  let right = 1.5;
  for (let i = 0; i < n; i++) {
    left = ((left * x + y) * x - y) * x + y;
    right = ((right * x + y) * x - y) * x + y;
    if (left > limit) break;
  }
  return right;
}
for (const n of [20, 30, 5].map(Number)) console.log(filter(n | 0, n / 40, n / 70, n < 25 ? "1e30" : 1e30, n & 1));
