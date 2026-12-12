// Threads update one array in loops of eight turns.
import { length, measureParts } from "./arrays.mjs";

const list = Array.from({ length }, (_, i) => i & 255);
measureParts(500, (begin, end) => {
  let sum = 0;
  for (let row = begin; row < end; row += 8) {
    for (let i = row, last = Math.min(row + 8, end); i < last; i++) sum += list[i] = (list[i] + 1) & 255;
  }
  return sum;
});
