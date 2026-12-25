// A search that copies its state at every step. Short arrays.
import { run } from "./common.mjs";

const size = 11;
function solve(placed) {
  if (placed.length === size) return 1;
  let count = 0;
  for (let column = 0; column < size; column++) {
    if (placed.every((other, row) => other !== column && Math.abs(other - column) !== placed.length - row))
      count += solve([...placed, column]);
  }
  return count;
}
run(size * 40, job => solve([job % size]));
