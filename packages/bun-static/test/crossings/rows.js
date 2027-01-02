import vm from "node:vm";

const rows = Array.from({ length: 3000 }, (_, id) => (id % 100 ? { id } : [id]));
// What the script has yet to read changes under it.
function change(n) {
  if (n % 1000 === 500) ((rows[n + 1] = { id: -n }), (rows[n + 2].id = 0.5), rows.splice(n + 3, 1), delete rows[n + 4]);
  else rows[n + 1] = rows[n];
}
const script = `let sum = 0, last;
  rows.forEach((row, n) => {
    sum = (sum * 3 + (row === last ? 7 : Array.isArray(row) ? row[0] : row.id)) % 1e9;
    last = row;
    if (n % 250 === 0) change(n);
  });
  sum`;
console.log(vm.runInNewContext(script, { rows, change }));
