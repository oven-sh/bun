// Threads update their parts of one array of doubles.
import { length, measureParts } from "./arrays.mjs";

const list = Array.from({ length }, (_, i) => (i & 255) + 0.5);
measureParts(1000, (begin, end) => {
  let sum = 0;
  for (let i = begin; i < end; i++) sum += list[i] = 256 - list[i];
  return sum;
});
