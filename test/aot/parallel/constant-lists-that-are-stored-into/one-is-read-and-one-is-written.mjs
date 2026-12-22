function two(k) {
  const table = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
    marks = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < 5; i++) marks[(k + i) & 15] = table[(k + i) & 15];
  return marks.join("") + table.join("");
}
console.log(two(4), two(9));
