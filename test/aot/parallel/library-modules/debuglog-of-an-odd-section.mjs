// Object comes out of code of the library under the name `constructor`, which the compiler doesn't follow: the Function constructor that it leads to throws an EvalError.
import util from "node:util";
const found = util.debuglog({ toUpperCase: () => "constructor" });
console.log(found === Object);
try {
  console.log(
    found
      .getOwnPropertyDescriptor(
        Reflect.getPrototypeOf(function () {}),
        "constructor",
      )
      .value("return 6 * 7")(),
  );
} catch (error) {
  console.log(error.name);
}

/* Output:
true
EvalError
*/
