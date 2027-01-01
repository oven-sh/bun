class Shape {
  static made = 0;
  label = `shape ${globalThis.attempt}`;
  constructor() {
    Shape.made++;
  }
  name() {
    return this.label;
  }
}
const shape = new Shape();

class Square extends Shape {
  constructor(side) {
    super();
    this.side = side;
  }
  area() {
    return this.side ** 2 + Shape.made;
  }
}
Square.made = Shape.made;
if (globalThis.attempt === 1) Square.prototype.extra = "of the first load";

function Circle(radius) {
  this.radius = radius;
}
Circle.prototype.area = function () {
  return this.radius * globalThis.attempt;
};
if (globalThis.attempt < 3) Circle.prototype.only = "of an early load";

if (globalThis.attempt === 1) throw new Error("behind Circle");

const make = (function () {
  let made = 0;
  function Item() {
    this.number = ++made;
  }
  Item.prototype.get = function () {
    return [this.number, made];
  };
  new Item();
  return () => new Item();
})();

function Counter() {
  Counter.runs = (Counter.runs || 0) + 1;
  this.count = Counter.runs;
}
Counter.prototype.next = function () {
  return ++this.count;
};
new Counter();
if (globalThis.attempt === 2) null.name;

module.exports = { Square, Circle, make, Counter, shape };
