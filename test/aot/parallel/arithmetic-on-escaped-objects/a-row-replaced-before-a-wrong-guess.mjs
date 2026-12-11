// A store behind a wrong guess goes into the row that the list holds now, not into the one that was read before.
function step(rows, fresh, options, j, k) {
  for (let i = 0; i < rows.length; i++) {
    const old = rows[i];
    rows[i] = fresh[i];
    const b = options.factor;
    const x = old[j];
    rows[i][j] = x * b * b;
    rows[i][k] = x * b;
  }
}
const j = process.argv.length & 1;
for (const options of JSON.parse(process.argv[9] ?? '[{"factor":3}, {"factor":"3"}, {"factor":null}]')) {
  const old = [j + 1.5, 2.5], fresh = [j + 10.5, 20.5];
  step([old], [fresh], options, j, 1 - j);
  console.log(old[0], old[1], "|", fresh[0], fresh[1]);
}
