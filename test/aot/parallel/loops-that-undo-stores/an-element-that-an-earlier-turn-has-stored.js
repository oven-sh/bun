// Flags: --aot-testing=CheckEffectsAtRunTime
// The inner loop stores to an element that its earlier turn has stored, so the value that is put back is noted once.
function makeTable() {
  const table = [];
  for (let i = 0; i < 3; i++) {
    const row = new Float64Array(4);
    for (let j = 0; j < 4; j++) row[j] = (i * 5 + j * 3) % 11;
    table.push(row);
  }
  table[1][0] = NaN;
  return table;
}
function addRows(table, rows, columns, sums) {
  for (let i = 0; i < rows; i++) {
    for (let j = columns - 1; j >= 0; j--) sums[i] = sums[i] * 3 + table[i][j];
  }
  return sums;
}
console.log(
  addRows(
    makeTable(),
    3,
    4,
    Array.from({ length: 4 }, () => 0),
  ).join(" "),
);
console.log(addRows(makeTable(), 2, 4, [0.5, 1.5]).join(" "));
