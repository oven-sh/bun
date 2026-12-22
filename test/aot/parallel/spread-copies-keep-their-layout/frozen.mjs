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
const make = () => ({ a: 1, b: 2 });
for (const g of [Object.freeze, Object.seal, Object.preventExtensions]) {
  const y = f(g(make()), 5);
  y.a = 9;
  y.n = 1;
  delete y.b;
  console.log(show(y));
}
