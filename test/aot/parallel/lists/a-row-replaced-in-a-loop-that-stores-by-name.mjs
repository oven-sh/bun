// Where a field is no number, the store goes into the row that the list holds now, not into the one that was read before.
function step(rows, fresh, list, j, k) {
  for (let i = 0; i < rows.length; i++) {
    const old = rows[i];
    rows[i] = fresh[i];
    const o = list[i];
    o.seen = i;
    const x = old[j];
    rows[i][j] = o.p * x * o.q;
    rows[i][k] = x * o.p;
  }
}
const j = process.argv.length & 1;
for (const list of JSON.parse(process.argv[9] ?? '[[{"p":3,"q":2}], [{"p":3,"q":2}], [{"p":"3","q":2}], [{"p":null,"q":2}]]')) {
  const old = [j + 1.5, 2.5], fresh = [j + 10.5, 20.5];
  step([old], [fresh], list, j, 1 - j);
  console.log(old[0], old[1], "|", fresh[0], fresh[1]);
}
