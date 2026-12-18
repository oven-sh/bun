// A time limit stops the program's own loop, even if nothing else of node:vm is used.
import { runInThisContext } from "node:vm";

globalThis.spin = () => {
  for (let n = process.argv.length; n;) n |= 1;
};
try {
  runInThisContext("spin()", { timeout: 20 });
} catch (error) {
  console.log(error.code);
}
