// Two numbers share a register in a loop that passes a number and a boolean on to its next turn. No call makes those.
// STATISTIC: LoopsWithLanes = 1
function filter(n, x, y) {
  let left = 0.5;
  let right = 1.5;
  let gain = 0.25;
  let hasRun = false;
  for (let i = 0; i < n; i++) {
    left = ((left * x + y) * x - y) * x + y;
    right = ((right * x + y) * x - y) * x + y;
    gain = 2.5;
    hasRun = true;
  }
  console.log(left, right, gain, hasRun);
}
for (const n of [0, 5, 30].map(Number)) filter(n | 0, n / 40, n / 7);
