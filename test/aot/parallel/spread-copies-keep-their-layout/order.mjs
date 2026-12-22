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
function f(p, i) {
  return { ...p, b: i };
}
const x = {};
x.b = 1;
x.a = 2;
const l = { a: 1, b: 2 };
const m = { b: 1, a: 2 };
console.log(show(f(x, 3)), show(f(l, 3)), show(f(m, 3)));
