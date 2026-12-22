// The comparison calls a function that stores to a field, and a variable of the file is stored behind the sort.
let total = 0,
  last = "";
const box = { n: 0 };
function keyOf(item) {
  box.n++;
  return item.k;
}
const keyOfNumber = value => {
  box.n++;
  return value % 7;
};
const items = [],
  numbers = [];
for (let i = 0; i < 20; i++) {
  items.push({ k: (i * 13) % 17, i });
  numbers.push((i * 11) % 23);
}
function sortAndCount(n) {
  for (let r = 0; r < n; r++) {
    items.sort((a, b) => keyOf(a) - keyOf(b));
    total++;
  }
}
function sortNumbersAndName(n) {
  for (let r = 0; r < n; r++) {
    numbers.sort((a, b) => keyOfNumber(a) - keyOfNumber(b));
    last = "round " + r;
    total += 2;
  }
}
function sortBackwards(n) {
  let sum = 0;
  for (let r = 0; r < n; r++) {
    items.sort((a, b) => (r & 1 ? keyOf(a) - keyOf(b) : keyOf(b) - keyOf(a)));
    sum += items[0].k;
    total++;
  }
  return sum;
}
sortAndCount(10);
console.log(items.map(item => item.k + ":" + item.i).join(" "), box.n > 0, total);
sortNumbersAndName(5);
console.log(numbers.join(" "), last, total);
console.log(sortBackwards(6), items.map(item => item.k).join(" "), total);
