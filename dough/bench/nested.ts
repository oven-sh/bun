import { measure } from "./harness.ts";

measure(8, () => {
  let x: i32 = 1, sum = 0;
  for (let round = 0; round < 10; round++) {
    const edges = new Map<i32, Map<i32, int>>();
    for (let i = 0; i < 200000; i++) {
      x = (Math.imul(x, 1103515245) + 12345) | 0;
      const from = (x >>> 8) & 4095, to = (x >>> 22) & 31;
      if (!edges.has(from)) edges.set(from, new Map<i32, int>());
      const inner = edges.get(from)!;
      inner.set(to, (inner.get(to) ?? 0) + 1);
    }
    for (const [from, inner] of edges) for (const [to, count] of inner) if (count > 2) sum += from ^ to;
  }
  return sum;
});
