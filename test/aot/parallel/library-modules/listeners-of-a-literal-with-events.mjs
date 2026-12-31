// The Function constructor comes out of code of the library under the name `constructor`, which the compiler doesn't follow: the call throws an EvalError: as a listener of an object whose `_events` is a function.
import { EventEmitter } from "node:events";
const found = EventEmitter.prototype.listeners.call({ _events: function () {} }, "constructor")[0];
console.log(found.name);
try {
  console.log(found("return 6 * 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
Function
EvalError
*/
