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
  return { ...p, z: i };
}
const make = () => ({ a: 1, b: 2 });
const x = f(make(), 1),
  y = f(x, 2),
  w = make();
console.log(show(x), show(y), show(w), w.z, "z" in w);
