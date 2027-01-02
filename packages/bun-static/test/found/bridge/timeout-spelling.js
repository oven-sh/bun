// The name of the option need not be a key in a literal.
import { runInThisContext } from "node:vm";

let isDone = false;
globalThis.spin = () => {
  for (const end = Date.now() + 5000; Date.now() < end;);
  isDone = true;
};
const options = {};
options.timeout = 200;
try {
  runInThisContext("spin()", options);
} catch (error) {
  console.log(error.code, isDone);
}
