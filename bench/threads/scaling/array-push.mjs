// Threads update their parts of one array, and one of them adds an element after each pass.
import { length, measureParts } from "./arrays.mjs";

const list = Array.from({ length }, (_, i) => i & 255);
measureParts(100, (begin, end) => {
  let sum = 0;
  for (let i = begin; i < end; i++) sum += list[i] = (list[i] + 1) & 255;
  if (!begin) list.push(0);
  return sum;
});
