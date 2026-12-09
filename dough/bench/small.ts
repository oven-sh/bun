import { measure } from "./harness.ts";

function neighbours(x: i32, y: i32, size: i32): [i32, i32][] {
  const all: [i32, i32][] = [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]];
  return all.filter(([a, b]) => a >= 0 && b >= 0 && a < size && b < size);
}

function most(...values: i32[]): i32 {
  let m = values[0];
  for (const v of values) if (v > m) m = v;
  return m;
}

measure(8, () => {
  const size = 300, height = new Int32Array(size * size);
  let sum = 0;
  for (let round = 0; round < 20; round++) {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const around = neighbours(x, y, size).map(([a, b]) => height[b * size + a]);
        height[y * size + x] = (most(x ^ y, round, ...around) + around.length) & 1023;
      }
    }
    sum += height[size * 7 + round];
  }
  return sum;
});
