// `f.call(..)` runs `f` more than once where `call` is a built-in that the program has laid on `f`.
let runs = 0;
const classes = [];
function make() {
  const value = runs++;
  classes.push(
    class {
      static value = value;
    },
  );
}
make.call = Object.groupBy;
make.call([1, 2], make);
console.log(classes[0].value);
console.log(classes[1].value);
