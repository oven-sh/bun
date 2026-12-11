// Threads add up parts of one array that nothing writes.
import { length, measureParts } from "./arrays.mjs";

const list = Array.from({ length }, (_, i) => i & 255);
measureParts(2000, (begin, end) => {
  let sum = 0;
  for (let i = begin; i < end; i++) sum += list[i];
  return sum;
});
