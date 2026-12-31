// A built-in that is called through call() is also an element of a list, of which nothing is known: what is read off it there is as it was, and its constructor evaluates no text in an executable.
const has = Object.prototype.hasOwnProperty;
const held = [JSON.parse("{}"), has][1];
console.log(has.call({ made: 1 }, "made"), held === has, typeof Object.getPrototypeOf(held).constructor);
try {
  console.log(Object.getPrototypeOf(held).constructor("return 7")());
} catch (error) {
  console.log(error.name);
}

/* Output:
true true function
EvalError
*/
