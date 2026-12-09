"use dough";
import { parallelFor } from "dough";

let finished = 0;
parallelFor(4, i => {
  finished++;
  return i;
});
console.log(finished);
