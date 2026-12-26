// A run without an argument makes the instances, but does not use them.

let misses = 0;
Object.defineProperty(globalThis, "missed", { get: () => misses++ });

class Shape {
  constructor(size) {
    this.size = size;
  }
}
class Square extends Shape {
  area() {
    return this.size ** 2;
  }
}
class Line extends Shape {
  area() {
    return 0;
  }
}
const shapes = [];
for (let k = 0; k < 2 * process.argv.length; k++) shapes.push(k & 1 ? new Square(k) : new Line(k));

function useAll() {
  let sum = 0;
  for (const shape of shapes) sum += shape.area() + shape.size;
  return sum;
}
if (process.argv[2]) {
  for (let k = 0; k < 9; k++) useAll();
  misses = 0;
  console.log(useAll(), misses);
}
