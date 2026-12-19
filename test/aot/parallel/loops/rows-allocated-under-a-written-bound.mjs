// A loop that makes a row in each turn has a written number as its bound, and more turns than one block of the heap has cells.
// STATISTIC: ArrayAllocationLoops = 2
function appended(columns) {
  const grid = [];
  for (let i = 0; i < 10; i++) grid[i] = new Array(columns);
  return grid;
}
function replaced(length, columns) {
  const grid = new Array(length).fill("old");
  for (let i = 0; i < 700; i++) grid[i] = new Array(columns);
  return grid;
}
for (const columns of JSON.parse('[3, 1, 4, 0, 300, "text"]')) {
  for (const grid of [appended(columns), replaced(699, columns), replaced(700, columns), replaced(702, columns)]) {
    const rows = grid.filter(row => row !== "old");
    console.log(grid.length, new Set(rows).size, [...new Set(rows.map(row => row.length + ":" + Object.keys(row)))]);
  }
}
