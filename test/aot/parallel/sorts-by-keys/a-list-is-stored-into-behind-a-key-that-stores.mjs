// STATISTIC: SortComparatorCallsElided >= 1
// The key may store into a field, and the next loop stores into a list.
class C {
  constructor(x) {
    this.x = x;
    this.n = 0;
  }
}
const list = [new C(1), new C(2), new C(5)];
function key(o) {
  if (o.x > 40) o.n++;
  return o.x;
}
const halves = JSON.parse("[0.5, 0.5, 0.5, 0.5, 0.5, 0.5]");
const rows = JSON.parse('[{"a":1},{"a":2},{"b":1,"a":3},{"a":"4"},{"a":1.5},{"c":1}]');
function use(n, into, from) {
  let s = 0;
  for (let i = 0; i < n; i++) list.sort((a, b) => key(a) - key(b));
  for (let j = 0; j < n; j++) {
    into[j] = j + 0.25;
    s += from[j].a * 2;
  }
  return s + " " + into.join();
}
const functions = [use, () => 0];
for (let k = 0; k < 7; k++) console.log(functions[k & 1](k, halves, rows));
