import { measure } from "./harness.ts";

measure(8, () => {
  const seen = new Map<i32, i32>();
  let x: i32 = 1;
  for (let i = 0; i < 3000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const key = (x >>> 12) & 0x3ffff;
    seen.set(key, ((seen.get(key) ?? 0) + 1) | 0);
  }
  let sum = 0;
  for (const [k, n] of seen) sum += k ^ n;
  return sum;
});
