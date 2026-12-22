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
const x = make();
delete x.a;
const y = f(x, 5);
console.log(show(y), y.a, "a" in y, show(f(make(), 1)));
x.a = 8;
console.log(show(f(x, 6)));
