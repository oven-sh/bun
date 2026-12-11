// In the minified text of a function, a keyword stays apart from a name that ends outside ASCII.
// Flags: --minify-whitespace
import { runInThisContext } from "node:vm";

// prettier-ignore
const functions = [
  list => { for (const café of list) return café; },
  list => { for (const 項目 in list) return 項目; },
  π => π instanceof Array,
  list => list.clé in list,
  list => new (class Été extends Array {})(...list).length,
  list => class { #é; static has = it => #é in it; }.has(list),
];
for (const written of functions) {
  try {
    console.log(await runInThisContext(`(${written})`)([7, 8]));
  } catch (error) {
    console.log(error.name);
  }
}
