// RUN: lower
// OPTIONS: builtin-modules
// DIAGNOSTIC: TS1359 2

// Where `await` is no operator it is a name for `bun run`, in the parameters of an arrow function too: in a function that is not async, and in the initializer of a field of a class in an async function. Code that is compiled cannot use that name in an expression, so each is reported.
var await = 1;
function holdsArrow() {
  return (value = await) => value;
}
async function holdsField() {
  return class {
    field = (value = await) => value;
  };
}
console.log(holdsArrow()(), holdsField);
