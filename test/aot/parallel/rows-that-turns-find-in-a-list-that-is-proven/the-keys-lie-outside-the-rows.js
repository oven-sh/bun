// Keys past the end of a row, below zero, and no whole numbers.
let seed = 7;
function draw(most) {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return Math.round((seed / 0x7fffffff) * most * 100) / 100;
}
function listOf(count, make) {
  const list = [];
  for (let i = 0; i < count; i++) list.push(make(i));
  return list;
}
function sums(table, a, b, count) {
  let sa = 0,
    sb = 0,
    ab = 0;
  for (let i = 0; i < count; i++) {
    sa = sa + table[i][a];
    sb = sb + table[i][b];
    ab = ab + table[i][a] * table[i][b];
  }
  return sa + " " + sb + " " + ab;
}
const table = listOf(25, () => listOf(4, () => draw(20)));
for (const a of [0, 3, 4, 7, -1, 1.5, 4294967295, 4294967296]) console.log(a, sums(table, a, 1, table.length));
