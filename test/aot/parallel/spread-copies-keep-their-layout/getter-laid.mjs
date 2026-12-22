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
let n = 0;
const x = make();
Object.defineProperty(x, "a", {
  get() {
    n++;
    return "got" + n;
  },
  enumerable: true,
  configurable: true,
});
const y = f(x, 5),
  z = f(make(), 6),
  w = f(y, 7);
console.log(show(y), show(z), show(w), n, x.a, n, typeof Object.getOwnPropertyDescriptor(y, "a").get);
