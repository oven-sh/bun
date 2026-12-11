// In the minified text of a function, `for ((async) of list)` keeps its parentheses.
// Flags: --minify
import { runInThisContext } from "node:vm";

function last(list) {
  let async;
  for ((async) of list);
  return async;
}
console.log(runInThisContext(`(${last})`)([7, 8]));
