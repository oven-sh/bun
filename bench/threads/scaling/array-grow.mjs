// Threads update their parts of one array in a loop that makes a call, and one of them keeps adding elements.
import { length, measureParts } from "./arrays.mjs";

const list = Array.from({ length }, (_, i) => i & 255);
const next = new Map(Array.from({ length: 256 }, (_, i) => [i, (i + 1) & 255]));
measureParts(50, (begin, end) => {
  let sum = 0;
  for (let i = begin; i < end; i++) sum += list[i] = next.get(list[i]);
  if (!begin) for (let i = 0; i < 1000; i++) list.push(i);
  return sum;
});
