// The classes and the functions of a load that threw leave nothing on those of the next.
const load = () => {
  try {
    return require("./shapes.cjs");
  } catch (error) {
    console.log(error.message);
  }
};
globalThis.attempt = 1;
load();
globalThis.attempt = 2;
load();
globalThis.attempt = 3;
const { Square, Circle, make, Counter } = load();
console.log(new Square(2).area(), new Square(2).name(), Square.made, new Square(1).extra);
console.log(new Circle(1).area(), new Circle(1) instanceof Circle, Circle.prototype.only);
console.log(make().get(), make().get(), new Counter().next(), new Counter().next(), Counter.runs);
