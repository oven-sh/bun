// A function that a parameter chooses stays anonymous, though a literal is passed for the parameter.
function make(flag) {
  return class {
    names() {
      const chosen = flag ? function () {} : () => {};
      const both = flag && function () {};
      const either = flag ?? class {};
      return [chosen.name, both?.name, either.name];
    }
  };
}
const A = make(true);
const B = make(null);
const C = make(-1);
console.log(new A().names(), new B().names(), new C().names());
