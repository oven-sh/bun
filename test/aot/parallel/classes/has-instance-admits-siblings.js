// A class whose Symbol.hasInstance admits its siblings: behind the test a read finds their getters, methods and added properties.
class Shape {
  draw() {}
}
class Sized extends Shape {
  size = 1;
  static [Symbol.hasInstance](value) {
    return "size" in value;
  }
}
// More classes than a set of layouts holds.
class C0 extends Shape {}
class C1 extends Shape {}
class C2 extends Shape {}
class C3 extends Shape {}
class C4 extends Shape {}
class C5 extends Shape {}
class C6 extends Shape {}
class C7 extends Shape {}
class C8 extends Shape {}
class WithGetter extends Shape {
  get size() {
    return "getter";
  }
}
class WithMethod extends Shape {
  size() {}
}
class WithProperty extends Shape {}
const added = new WithProperty();
added.size = true;

const last = { size: 0 };
function measure(shape) {
  if (shape instanceof Sized) last.size = shape.size;
  console.log(typeof last.size);
}
const shapes = [new C0(), new C1(), new C2(), new C3(), new C4(), new C5(), new C6(), new C7(), new C8()];
shapes.push(new Sized(), new WithGetter(), new WithMethod(), added);
for (const shape of shapes) measure(shape);
