"use dough";
import { parallel, parallelParts } from "dough";

function collatz(start: int): int {
  let steps = 0;
  for (let n = start; n !== 1; steps++)
    n = n % 2 === 0 ? Math.trunc(n / 2) : 3 * n + 1;
  return steps;
}

console.log(parallel([27, 97, 871], n => collatz(n)).join());

const pixels = parallelParts(new Uint8Array(8), 2, (part, from) => {
  part.fill(from & 255);
});
console.log(pixels.join());
