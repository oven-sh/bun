// The sum of a column is stored on one side of a test only, and another store follows it there.
function weigh(rows, weights, sums, marks, width) {
  return height => {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let y = 0;
      for (; y < height; y++) sum += rows[y][x] * weights[y];
      if (sum > 0) {
        sums[x] = sum;
        marks[x] = 1.5;
      }
    }
  };
}
function numbers(seed) {
  const list = [];
  for (let place = 0; place < 13; place++) list.push(((seed + place * place) % 7) - 3.25);
  return list;
}
for (let round = 0; round < 6; round++) {
  const rows = [];
  for (let y = 0; y < 13; y++) rows.push(numbers(y * round));
  const sums = rows[7];
  const marks = rows[6];
  weigh(rows, numbers(round), sums, marks, (3 + round) & 7)((8 - round) & 7);
  console.log(sums.join(), marks.join());
}

