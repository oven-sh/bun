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
function f({ a, ...rest }) {
  return rest;
}
const make = () => ({ a: 1, b: 2, c: 3 });
const r = f(make());
r.b = 9;
console.log(show(r), show({ ...r, a: 4 }));
