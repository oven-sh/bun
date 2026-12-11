// Threads put new objects in their parts of one array.
import { length, measureParts } from "./arrays.mjs";

const list = Array.from({ length }, (_, i) => ({ value: i & 255 }));
measureParts(50, (begin, end) => {
  let sum = 0;
  for (let i = begin; i < end; i++) sum += (list[i] = { value: (list[i].value + 1) & 255 }).value;
  return sum;
});
