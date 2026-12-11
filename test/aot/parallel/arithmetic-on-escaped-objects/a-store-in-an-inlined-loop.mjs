// A store in a loop that is inlined into a speculative body happens whatever kind of row is read behind it.
// STATISTIC: SpeculativeBodies >= 1
const unseen = name => Reflect[process.argv[9] ?? name];
function step(rows, out, options, key) {
  for (let i = 0; i < rows.length; i++) {
    const k = options[key];
    console.log(i, out[1]);
    const row = rows[i];
    out[1] = k * k * i;
    row[0] = row[0] * k;
  }
}
const rows = [[1.5, 2.5], [1, 2], [3, 4]];
const out = [0.5, 0.5];
function outer(options, j) {
  step(rows, out, options, "rate");
  return j * j * j;
}
for (const rate of [2, 3, 0.5]) {
  console.log(unseen("apply")(outer, null, [{ rate }, 2]), out[1], rows.join("|"));
}
