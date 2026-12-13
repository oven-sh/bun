// In the minified text of a function, what is left of a constant condition keeps its parentheses beside `??` and `**`.
// Flags: --minify
import { runInThisContext } from "node:vm";

const functions = [
  x => x.none ?? (true ? x.other || x : 0),
  x => (false ? 0 : x && x.none) ?? 3,
  x => (true ? -x : 0) ** 2,
  x => (null ?? (true && ~x)) ** 2,
  async x => (false || (await x)) ** 2,
];
for (const written of functions) {
  try {
    console.log(await runInThisContext(`(${written})`)(2));
  } catch (error) {
    console.log(error.name);
  }
}
