import { measure } from "./harness.ts";

measure(8, () => {
  const live = new Set<u32>();
  let x: i32 = 1, hits = 0;
  for (let i = 0; i < 4000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    const key = (x >>> 8) & 0xffff;
    if ((x & 0x3000000) !== 0) hits += live.has(key) ? 1 : 0;
    else if (!live.delete(key)) live.add(key);
  }
  return hits + live.size;
});
