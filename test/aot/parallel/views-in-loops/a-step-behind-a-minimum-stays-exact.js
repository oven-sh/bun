// Math.min(above, left) + 1 is exact whatever `left` is, and left + 1 is not. The sum stays as it is written, so the loop is unrolled.
// STATISTIC: UnrolledLoopsEmitted >= 1
function distance(a, b, row) {
  for (let i = 0; i < a.length; i++) {
    let diagonal = row[0];
    let left = (row[0] = i + 1);
    for (let j = 0; j < b.length; j++) {
      const above = row[j + 1];
      left = Math.min(diagonal + (a.charCodeAt(i) === b.charCodeAt(j) ? 0 : 1), Math.min(above, left) + 1);
      row[j + 1] = left;
      diagonal = above;
    }
  }
  return row[b.length];
}
for (let n = 1; n < 50; n++) console.log(distance("ab".repeat(n), "ba".repeat(n), new Int32Array(2 * n + 1)));
