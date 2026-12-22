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
Object.defineProperty(x, "b", {
  get() {
    throw new Error("no");
  },
  enumerable: true,
});
try {
  f(x, 1);
} catch (e) {
  console.log(e.message);
}
console.log(show(f(make(), 2)));
