import { measure } from "./harness.ts";

function step(from: u8[][], to: u8[][]): int {
  let alive = 0;
  for (let y = 1; y + 1 < from.length; y++) {
    for (let x = 1; x + 1 < from[y].length; x++) {
      const around = from[y - 1][x - 1] + from[y - 1][x] + from[y - 1][x + 1] + from[y][x - 1] + from[y][x + 1] + from[y + 1][x - 1] + from[y + 1][x] + from[y + 1][x + 1];
      to[y][x] = around === 3 || (around === 2 && from[y][x] === 1) ? 1 : 0;
      alive += to[y][x];
    }
  }
  return alive;
}

measure(8, () => {
  const a: u8[][] = [], b: u8[][] = [];
  let x: i32 = 1, sum = 0;
  for (let y = 0; y < 300; y++) {
    const row: u8[] = [];
    for (let i = 0; i < 300; i++) {
      x = (Math.imul(x, 1103515245) + 12345) | 0;
      row.push(y % 299 === 0 || i % 299 === 0 ? 0 : (x >>> 20) & 1);
    }
    b.push(row.map<u8>(() => 0));
    a.push(row);
  }
  for (let round = 0; round < 60; round++) sum += step(a, b) + step(b, a);
  return sum;
});
