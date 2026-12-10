// The row of a loop is read in front of it off a field, and the loop calls a small function with a loop of its own over a field of the same or of another name.
const first = JSON.parse('{"rows":[[1,2,3],[4,5,6]],"names":["a","bb"]}');
const second = JSON.parse('{"rows":[[10,20,30],[40,50,60]],"names":["c","ddd"]}');
function lengthsOfNames(h) {
  let t = 0;
  for (let j = 0; j < h.rows.length; j++) t += h.names[j].length;
  return t;
}
function sumOfRow(h, k) {
  let t = 0;
  for (let j = 0; j < h.rows[k].length; j++) t += h.rows[k][j];
  return t;
}
function behindManyValues(g, o, n) {
  let s = 0,
    q = 0;
  q += n * 1 + 0;
  q ^= n * 2 + 1;
  q ^= n * 3 + 2;
  q += n * 4 + 3;
  q ^= n * 5 + 4;
  q ^= n * 6 + 5;
  q += n * 7 + 6;
  q ^= n * 8 + 7;
  q ^= n * 9 + 8;
  q += n * 10 + 9;
  q ^= n * 11 + 10;
  q ^= n * 12 + 11;
  q += n * 13 + 12;
  for (let r = n - 1; r >= 0; r--) for (let c = 0; c < g.rows[r].length; c++) s += g.rows[r][c] * lengthsOfNames(o);
  return s + q;
}
function sumsOfOther(g, o, n) {
  let s = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < g.rows[r].length; c++) s += g.rows[r][c] + sumOfRow(o, r);
  return s;
}
function sumsOfItself(g, o, n, depth) {
  let s = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < g.rows[r].length; c++) {
      s += g.rows[r][c];
      if (depth) s += sumsOfItself(o, g, 1, depth - 1);
    }
  }
  return s;
}
console.log(behindManyValues(first, second, 2), behindManyValues(second, first, 1), behindManyValues(first, second, 1));
console.log(sumsOfOther(first, second, 2), sumsOfOther(second, first, 2));
console.log(sumsOfItself(first, second, 2, 2), sumsOfItself(second, first, 2, 1));
