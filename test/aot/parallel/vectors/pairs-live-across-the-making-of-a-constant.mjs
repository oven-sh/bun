// Two numbers share a register while the runtime makes the function and the built-in that the turn names first.
// STATISTIC on x64: LoopsWithLanes = 1
function finish() {}
function filter(n, x, y) {
  let left = 0.5;
  let right = 1.5;
  let callback = null;
  let holder = null;
  for (let i = 0; i < n; i++) {
    left = ((left * x + y) * x - y) * x + y;
    right = ((right * x + y) * x - y) * x + y;
    callback = finish;
    holder = WeakRef;
  }
  console.log(left, right, callback?.name, holder?.name);
}
for (const n of [0, 5, 30].map(Number)) filter(n | 0, n / 40, n / 7);
