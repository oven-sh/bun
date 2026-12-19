// The default of a parameter reads a later parameter in its dead zone, though a literal is passed for it.
function make(first = second + 1, second) {
  return class {
    sum() {
      return first + second;
    }
  };
}
const Given = make(1, 2);
console.log(new Given().sum());
try {
  const Defaulted = make(undefined, 2);
  console.log(new Defaulted().sum());
} catch (error) {
  console.log(error.name);
}
