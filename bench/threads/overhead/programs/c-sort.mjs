import { random } from "./lib/work.mjs";
function sort(a, low, high, depth) {
  if (low >= high) return;
  const pivot = a[(low + high) >> 1];
  let i = low,
    j = high;
  while (i <= j) {
    while (a[i] < pivot) i++;
    while (a[j] > pivot) j--;
    if (i <= j) {
      const t = a[i];
      a[i++] = a[j];
      a[j--] = t;
    }
  }
  if (depth) {
    const t = new Thread(sort, a, low, j, depth - 1);
    sort(a, i, high, depth - 1);
    t.join();
  } else {
    sort(a, low, j, 0);
    sort(a, i, high, 0);
  }
}
const r = random(9),
  data = Array.from({ length: 1000000 }, () => Math.floor(r() * 1e9));
sort(data, 0, data.length - 1, 2);
console.log(data[500000]);
