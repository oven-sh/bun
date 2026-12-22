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
let n = 0;
const x = {
  get a() {
    n++;
    return n;
  },
  b: 2,
  c: 3,
};
const y = f(x, 5),
  w = f(y, 7);
console.log(show(y), show(w), n);
