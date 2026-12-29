// A loop that steps the elements of a row in each turn, where the row is chosen by the loop around.
class Table {
  data: number[][] = [[1], [2]];
  step(count: number) {
    for (let i = 0; i < count; i++)
      for (let j = 0; j < 9; j++) {
        const row = this.data[i];
        if (row) for (let k = 0; k < row.length; k++) row[k] += 1;
      }
  }
}
const table = new (JSON.parse("0", () => Table))();
table.step(2);
console.log(table.data.join());
