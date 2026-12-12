// In the minified text of a function, a value in the place of a name gets the parentheses and spaces that it needs.
// Flags: --minify --define=OFFSET=-1 --define=LIMIT=5 --define=CONFIG={"port":80}
import { runInThisContext } from "node:vm";

Object.assign(globalThis, { OFFSET: -1, LIMIT: 5, CONFIG: { port: 80 } });
// prettier-ignore
const functions = [
  x => x - OFFSET,
  x => { const step = -1; return x - step; },
  x => (OFFSET) ** x,
  x => (OFFSET).toFixed(x),
  x => LIMIT
    .toFixed(x),
  () => (CONFIG),
  () => (CONFIG.port + 1),
  x => { (CONFIG).port = x; return x; },
];
for (const written of functions) {
  try {
    console.log(await runInThisContext(`(${written})`)(2));
  } catch (error) {
    console.log(error.name);
  }
}
