// A loop that gathers a column still makes its test of another element of each row.
function multiply(left: number[][], right: number[][], product: number[][], width: number, depth: number) {
  const column = new Array(depth);
  for (let x = 0; x < width; x++) {
    for (let z = 0; z < depth; z++) {
      const element = right[z][x];
      if (right[z][z] !== undefined) column[z] = element;
    }
    for (let y = 0; y < width; y++) {
      let sum = 0;
      for (let z = 0; z < depth; z++) sum += left[y][z] * column[z];
      product[y][x] = sum;
    }
  }
}
function table(shortRow: number): number[][] {
  const rows: number[][] = [];
  for (let y = 0; y < 12; y++) {
    const row: number[] = [];
    for (let x = 0; x < (y === shortRow ? 5 : 12); x++) row.push(y * 10 + x + 0.5);
    rows.push(row);
  }
  if (shortRow === 7) delete rows[5][5];
  return rows;
}
for (let round = 0; round < 8; round++) {
  const product = table(-1);
  multiply(table(-1), table(round), product, 4 + (round & 1), 11 + (round & 1));
  console.log(product[0].join());
}
