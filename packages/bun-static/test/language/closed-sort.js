// The comparator is called as in Bun, so even an inconsistent one gives the same order.
let seed = process.argv.length;
const random = limit => ((seed = (Math.imul(seed, 1103515245) + 12345) | 0) >>> 8) % limit;
const shapes = [
  () => random(1000),
  i => i,
  i => -i,
  i => (random(30) ? i : random(1000)),
  i => (i % 97) * 40 + (i >> 7),
  i => ((i >> 4) % 13) * 100 + (i & 15),
  () => (random(9) ? random(50) : NaN),
];
for (const length of [2, 7, 8, 9, 14, 64, 65, 130, 777, 5000]) {
  let hash = 0;
  const note = x => (hash = (Math.imul(hash, 31) + (x | 0)) | 0);
  for (const shape of shapes) {
    const rows = Array.from({ length }, (_, id) => ({ id, key: shape(id) }));
    const view = Float64Array.from(rows, row => row.key);
    for (const row of rows.toSorted((a, b) => (note(a.id), note(b.id), a.key - b.key))) note(row.id);
    for (const name of rows.map(row => "n" + row.id).sort(() => random(8) - 2)) note(+name.slice(1));
    for (const x of view.sort((a, b) => (note(a), note(b), b - a))) note(x);
  }
  console.log(length, hash);
}
