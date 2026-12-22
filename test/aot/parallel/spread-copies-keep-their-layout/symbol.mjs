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
const s = Symbol("s");
const make = () => ({ a: 1, b: 2 });
const x = make();
x[s] = 4;
const y = f(x, 5);
console.log(show(y), y[s], show(f(make(), 1)));
