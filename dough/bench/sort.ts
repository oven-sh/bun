import { measure } from "./harness.ts";

measure(8, () => {
  const a: i32[] = [];
  let x: i32 = 1;
  for (let i = 0; i < 1000000; i++) a.push((x = (Math.imul(x, 1103515245) + 12345) | 0));
  a.sort((p, q) => p - q);
  return a[500000];
});
