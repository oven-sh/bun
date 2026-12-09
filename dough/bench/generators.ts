import { measure } from "./harness.ts";

function* numbers(count: i32): Generator<i32> {
  let x: i32 = 1;
  for (let i = 0; i < count; i++) yield (x = (Math.imul(x, 1103515245) + 12345) | 0);
}

function* sums(count: i32): Generator<i32> {
  let before: i32 = 0;
  for (const x of numbers(count)) {
    if ((x & 0x300) !== 0) yield (before + x) | 0;
    before = x;
  }
}

const count = 10000000 + process.argv.length - process.argv.length;
measure(6, () => {
  let total: i32 = 0;
  for (const x of sums(count)) total ^= x;
  return total;
});
