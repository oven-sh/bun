import { measure } from "./harness.ts";

function find(sorted: string[], wanted: string): int {
  let low = 0, high = sorted.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (sorted[middle] === wanted) return middle;
    if (sorted[middle] < wanted) low = middle + 1;
    else high = middle - 1;
  }
  return -1;
}

const names: string[] = [], wanted: string[] = [];
let x: i32 = 1;
for (let i = 0; i < 5000; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  names.push(["@types/", "babel-plugin-", "is-", ""][i & 3] + (x >>> 8).toString(36));
  wanted.push((x & 0x300) === 0 ? names[i] + "x" : names[i].slice(0, 2) + names[i].slice(2));
}
names.sort();

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 100; round++) for (const w of wanted) sum += find(names, w);
  return sum;
});
