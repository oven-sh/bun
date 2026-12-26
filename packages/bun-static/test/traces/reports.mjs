import { statSync } from "node:fs";

const n = process.argv.length;
function problem(message) {
  const error = new TypeError(message + n);
  return n ? error : null;
}
function report() {
  console.error(problem("printed"));
  console.error(problem("as text").stack);
  console.trace("traced");
  try {
    statSync(n);
  } catch (error) {
    console.error(error);
  }
}
report();
setTimeout(function later() {
  throw new RangeError("late");
}, 1);
