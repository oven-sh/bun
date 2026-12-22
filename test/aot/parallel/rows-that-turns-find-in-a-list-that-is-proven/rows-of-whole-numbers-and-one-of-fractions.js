// The kinds of storage differ from row to row.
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
const table = listOf(30, i => listOf(4, k => (i === 17 ? draw(9) : (i * 7 + k) % 23)));
for (let a = 0; a < 4; a++) console.log(a, sums(table, a, (a + 1) % 4, table.length));
