// The Function constructor comes out of code of the library under the name `constructor`, which the compiler doesn't follow: the call throws an EvalError: as a listener of a Proxy.
import { EventEmitter } from "node:events";
const anything = new Proxy({}, { get: () => function () {} });
try {
  console.log(EventEmitter.prototype.rawListeners.call(anything, "constructor")[0]("return 6 * 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
EvalError
*/
