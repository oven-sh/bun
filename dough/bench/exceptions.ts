import { measure } from "./harness.ts";

class Refusal {
  constructor(readonly at: i32) {}
}

function digits(x: i32, left: i32): i32 {
  if ((x & 15) > 13) throw new Refusal(x);
  return left === 0 ? x & 15 : Math.imul(digits(x >> 4, left - 1), 17) ^ x;
}

measure(6, () => {
  let x: i32 = 1, sum: i32 = 0;
  for (let i = 0; i < 3000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    try {
      sum = (sum + digits(x >> 8, (x >>> 5) & 7)) | 0;
    } catch (e) {
      if (e instanceof Refusal) sum ^= e.at;
    }
  }
  return sum;
});
