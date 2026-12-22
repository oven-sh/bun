const rounds = Number(process.argv[2] ?? 3);
function grid(height, width, step) {
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = [];
    for (let x = 0; x < width; x++) row.push(((x * 7 + y * 5) % 11) + step);
    rows.push(row);
  }
  return rows;
}
function zigzag(rows, height, width) {
  let s = 0;
  for (let y = 0; y < height - 1; y++) for (let x = 0; x < width; x++) s = s + rows[y + (x & 1)][x];
  return s;
}
const numbers = grid(6, 8, 0.5);
numbers[3] = [1, 2, 3, 4, 5, 6, 7, 8];
const said = [];
for (let round = 0; round < rounds; round++) {
  try {
    said.push(String(zigzag(numbers, 6, 8)));
  } catch (error) {
    said.push(error.constructor.name);
  }
}
console.log(said.join(" "));
