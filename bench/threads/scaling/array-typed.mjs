// Threads update their parts of one typed array.
import { length, measureParts } from "./arrays.mjs";

const list = Int32Array.from({ length }, (_, i) => i & 255);
measureParts(1000, (begin, end) => {
  let sum = 0;
  for (let i = begin; i < end; i++) sum += list[i] = (list[i] + 1) & 255;
  return sum;
});
