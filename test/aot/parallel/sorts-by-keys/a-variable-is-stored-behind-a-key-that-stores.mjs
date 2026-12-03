// STATISTIC: SortComparatorCallsElided >= 1
// The key stores into a field, and the turn stores into a variable of the file behind the sort.
class C {
  constructor(x) {
    this.x = x;
    this.n = 0;
  }
}
const list = [new C(1), new C(2), new C(5)];
let total = 0;
function key(o) {
  o.n++;
  return o.x;
}
function use(n) {
  for (let i = 0; i < n; i++) {
    list.sort((a, b) => key(a) - key(b));
    total++;
  }
}
use(JSON.parse("3"));
use(2);
console.log(total, list[2].n);
