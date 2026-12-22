// Rows of an object's list are iterated in a loop inside a loop, and once more behind the inner one.
function sumRows(table, every) {
  let sum = 0;
  for (let i = 0; i < table.size; i++) {
    for (let j = table.size - 1; j >= i; j--) for (const element of table.rows[i]) sum += element;
    for (const element of table.rows[i % every]) sum += element;
  }
  return sum;
}
const table = JSON.parse('{"rows":[[1],[2]],"size":2}'),
  every = process.argv.length;
console.log(sumRows(table, every));
