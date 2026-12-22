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
const x = JSON.parse('{"__proto__": {"x": 1}, "a": 1}');
const y = f(x, 5);
console.log(Reflect.ownKeys(y).join(), y.x, Object.getPrototypeOf(y) === Object.prototype);
const z = { __proto__: { up: 1 }, a: 2, b: 3 };
console.log(show(f(z, 1)), f(z, 1).up);
