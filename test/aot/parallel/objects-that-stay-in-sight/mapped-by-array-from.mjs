// Array.from hands the values of a set, a map or one of their iterators to its mapper and to nobody else.
// STATISTIC: ClosedPrototypeObjects >= 1
class Shape {
  size = 1.5;
  times(other) {
    return this.size * other.size;
  }
}
const set = new Set([new Shape(), new Shape()]);
const map = new Map().set("key", new Shape());
console.log(Array.from(set, (shape, index) => shape.times(shape) + index).join());
console.log(Array.from(map.values(), shape => shape.times(shape)).join());
console.log(Array.from(set.values(), shape => shape)[1].size + 1);

const held = { count: 1 };
const withOwnIterator = new Set([held]);
withOwnIterator[Symbol.iterator] = function* () {
  this.forEach(value => (value.count = "changed"));
  yield "own";
};
console.log(Array.from(withOwnIterator, value => value + 1).join(), held.count + 1);
