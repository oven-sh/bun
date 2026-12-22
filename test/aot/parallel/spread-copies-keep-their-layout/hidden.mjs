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
const make = () => ({ a: 1, b: 2, c: 3 });
const x = Object.defineProperty(make(), "a", { enumerable: false });
console.log(show(f(x, 5)), f(x, 5).a, show(f(make(), 5)));
const r = Object.defineProperty(make(), "c", { writable: false });
const y = f(r, 5);
y.c = 10;
console.log(show(y));
