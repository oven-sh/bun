class Tk {
  constructor(v) {
    this.v = v;
  }
  at(i) {
    return this.v + i;
  }
}
const show = o =>
  JSON.stringify(o) +
  " " +
  Reflect.ownKeys(o).map(String).join() +
  " " +
  (Object.getPrototypeOf(o) === Object.prototype) +
  Object.isFrozen(o) +
  Object.isExtensible(o);
class Shape {
  constructor(m) {
    this.m = m;
  }
  at(i) {
    return i & 1 && this.m.k ? { ...this.m, c: this.m.k } : this.m;
  }
}
const paint = v => ({ c: new Tk(v), s: v });
const shapes = [new Shape({ ...paint(1), k: new Tk(9) }), new Shape(paint(3))];
let t = 0;
for (let i = 0; i < 400; i++) {
  const m = shapes[(i >> 1) & 1].at(i);
  t += m.c.at(1) + m.s + (m.k ? 100 : 0);
}
console.log(t, show(shapes[0].at(1)), show(shapes[1].at(1)));
