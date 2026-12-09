// What is known of the rows of a table lasts while numbers are stored in them, unless a row is the table.
function scale(m, n, by) {
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) m[i][j] = m[i][j] * by + 1;
  return m;
}
function add(a, b, n) {
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) a[i][j] += b[i][j];
  return a;
}
function replace(m, n, row) {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      sum += m[i][j];
      if (j === 2) m[i] = row;
    }
  }
  return sum;
}
function shift(m, n) {
  let sum = 0;
  for (let j = 0; j < n; j++) {
    sum += m[0][j];
    if (j === 3) m.unshift(m.pop());
  }
  return sum;
}
class Plain {
  constructor(rows) { this.rows = rows; }
  get(i, j) { return this.rows[i][j]; }
}
class Turned {
  constructor(of) { this.of = of; }
  get(i, j) { return this.of.get(j, i); }
}
function trace(m, n, each) {
  let sum = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) sum += each.call(m, m.get(i, j), j);
  return sum;
}
const table = n => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => i * n + j));
const weights = [x => x, (x, j) => x * j, (x, j) => x - j, function (x) { return this.get(0, 1) + x; }];
const out = [];
let total = 0;
for (let round = 0; round < 400; round++) {
  total += scale(table(6), 6, 0.5)[5][5] + add(table(6), table(6), 6)[4][4] + replace(table(6), 6, table(6)[3]) + shift(table(6), 6);
  for (const w of weights) total += trace(new Plain(table(5)), 5, w) + trace(new Turned(new Plain(table(5))), 5, w);
}
out.push(total);
if (process.env.DOUGH_PROFILE === undefined) {
  const attempt = f => {
    try {
      return String(f());
    } catch (e) {
      return e.name;
    }
  };
  const inItself = () => {
    const m = table(4);
    m[1] = m;
    return m;
  };
  out.push(attempt(() => scale(inItself(), 4, 2).length));
  const numbers = [1, 2, 3, 4];
  const holder = [numbers, numbers, numbers, numbers];
  out.push(attempt(() => add(holder, holder, 4)));
  const other = table(4);
  out.push(attempt(() => add([other, [1, 2, 3, 4], [1, 2, 3, 4], [1, 2, 3, 4]], other, 4).slice(1)));
  const late = table(4);
  late[0][2] = { valueOf: () => ((late[0] = [9, 9, 9, 9]), 1) };
  out.push(attempt(() => scale(late, 4, 2)));
  Array.prototype.toString = () => "changed";
  out.push(String([1]), [1] + "", `${[2]}`);
}
console.log(out.join("\n"));
