// The Function constructor comes out of code of the library under the name `constructor`, which the compiler doesn't follow: the call throws an EvalError: as a listener, where a field of a class has made the table of the listeners a function.
import { EventEmitter } from "node:events";
class Odd extends EventEmitter {
  _events = function () {};
}
try {
  console.log(new Odd().rawListeners("constructor")[0]("return 6 * 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
EvalError
*/
