import { measure } from "./harness.ts";

function fib(n: int): int {
  return n < 2 ? n : fib(n - 1) + fib(n - 2);
}

function ackermann(m: int, n: int): int {
  return m === 0 ? n + 1 : ackermann(m - 1, n === 0 ? 1 : ackermann(m, n - 1));
}

function queens(n: i32, row: i32, columns: i32, left: i32, right: i32): int {
  if (row === n) return 1;
  let count = 0;
  for (let free = ~(columns | left | right) & ((1 << n) - 1); free !== 0; free &= free - 1) {
    const bit = free & -free;
    count += queens(n, row + 1, columns | bit, (left | bit) << 1, (right | bit) >> 1);
  }
  return count;
}

const given = new Int32Array([34, 9, 12]);
measure(8, () => fib(given[0]) + ackermann(3, given[1]) + queens(given[2], 0, 0, 0, 0));
