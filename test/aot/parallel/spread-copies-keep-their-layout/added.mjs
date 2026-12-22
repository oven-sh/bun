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
const x = make();
x.z = 7;
x["0"] = "zero";
x[process.argv[0] ? "dyn" : ""] = 1;
const y = f(x, 5);
y.q = 1;
console.log(show(y), y.z, y.dyn, y[0], show(f(make(), 1)), x.q);
