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
  return Object.assign({}, p, { b: i });
}
const make = () => ({ a: 1, b: 2, c: new Tk(1) });
const y = f(make(), 5);
console.log(show(y), y.c.at(1));
const x = make();
Object.defineProperty(x, "a", {
  get() {
    return "g";
  },
  enumerable: true,
});
console.log(show(f(x, 1)));
