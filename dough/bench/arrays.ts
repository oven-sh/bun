import { measure } from "./harness.ts";

measure(8, () => {
  let x: i32 = 1, sum = 0;
  for (let round = 0; round < 3000; round++) {
    const sorted: i32[] = [];
    for (let i = 0; i < 200; i++) {
      x = (Math.imul(x, 1103515245) + 12345) | 0;
      let low = 0, high = sorted.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (sorted[middle] < x >> 16) low = middle + 1;
        else high = middle;
      }
      sorted.splice(low, 0, x >> 16);
    }
    const both = [...sorted.slice(50), ...sorted.slice(0, 50)].reverse().concat(sorted);
    for (let i = 0; i < 200; i += 5) sum += both.indexOf(sorted[i]) + (both.includes(i) ? 1 : 0);
    both.splice(10, 100);
    for (let i = 0, j = both.length - 1; i < j; i += 2, j--) [both[i], both[j]] = [both[j], both[i]];
    sum += both[7] + both.length;
  }
  return sum;
});
