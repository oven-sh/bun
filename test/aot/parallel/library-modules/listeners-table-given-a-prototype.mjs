// The Function constructor comes out of code of the library under the name `constructor`, which the compiler doesn't follow: the call throws an EvalError: as a listener, once the table of the listeners inherits from a function.
import { EventEmitter } from "node:events";
const emitter = new EventEmitter();
for (const value of Object.values(emitter))
  if (value && typeof value === "object") Object.setPrototypeOf(value, function () {});
try {
  console.log(emitter.rawListeners("constructor")[0]("return 6 * 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
EvalError
*/
