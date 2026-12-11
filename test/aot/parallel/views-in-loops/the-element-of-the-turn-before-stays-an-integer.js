// A variable that is undefined only behind a read outside its view is an integer in the typed copy of the loop, and so is the least of sums of it.
// STATISTIC: AbsentElementWideningsAvoided >= 2
function least(row) {
  let found = 0;
  let before = 0;
  for (let j = 0; j < row.length; j++) {
    found = Math.min(before + 1, found + 1);
    before = row[j + 1];
  }
  return `${found} ${before}`;
}
for (let n = 0; n < 40; n++) console.log(least(new Uint8Array(n).fill(n - 20)));
