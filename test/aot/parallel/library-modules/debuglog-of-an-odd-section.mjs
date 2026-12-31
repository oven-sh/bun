// As in Node, a section named `constructor` does not return Object, so it leads to no Function constructor.
import util from "node:util";
const found = util.debuglog({ toUpperCase: () => "constructor" });
console.log(found === Object);
try {
  console.log(found.getOwnPropertyDescriptor(Reflect.getPrototypeOf(function () {}), "constructor").value("return 6 * 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
false
TypeError
*/
