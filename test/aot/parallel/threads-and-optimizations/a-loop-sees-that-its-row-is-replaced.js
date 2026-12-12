// The row is read in front of the loop.
// Env: BUN_JSC_useJSThreads=1
// Flags: --aot-testing=ShareEverything
const newRow = value => Array.from({ length: 64 }, () => value);
const rows = Array.from({ length: 2 }, () => newRow(0.5));
const seen = newRow(0.5);
function wait(rows, i, seen) {
  for (let k = 0; ; k = (k + 1) & 63) {
    const value = rows[i][k];
    if (value > 1) return value;
    seen[k] += value;
  }
}
for (let i = 0; i < 2; i++) {
  const thread = new Thread(() => wait(rows, i, seen));
  for (const goal = seen[0] + 1000; seen[0] < goal;);
  rows[i] = newRow(1.5);
  console.log(thread.join());
}
