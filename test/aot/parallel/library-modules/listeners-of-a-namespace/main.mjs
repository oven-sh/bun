// The Function constructor comes out of code of the library under the name `constructor`, which the compiler doesn't follow: the call throws an EvalError: as a listener of the namespace of a module that exports `_events`.
import { EventEmitter } from "node:events";
import * as space from "./space.mjs";
try {
  console.log(EventEmitter.prototype.rawListeners.call(space, "constructor")[0]("return 6 * 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
EvalError
*/
