import { measure } from "./harness.ts";

class Pool {
  depth = 0;
  most = 0;
}

class Held {
  constructor(private readonly pool: Pool) {
    pool.most = Math.max(pool.most, ++pool.depth);
  }
  [Symbol.dispose](): void {
    this.pool.depth--;
  }
}

function step(pool: Pool, x: i32): i32 {
  using held = new Held(pool);
  if ((x & 0xff0) === 0) throw new RangeError("odd");
  return x >>> 28;
}

function twice(pool: Pool, x: i32): i32 {
  pool.depth++;
  try {
    return step(pool, x) + step(pool, x >> 3);
  } finally {
    pool.depth--;
  }
}

measure(8, () => {
  const pool = new Pool();
  let x: i32 = 1, sum = 0;
  for (let i = 0; i < 10000000; i++) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    try {
      sum += twice(pool, x);
    } catch {
      sum--;
    }
  }
  return sum + pool.most + pool.depth;
});
