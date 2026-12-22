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
const y = f(make(), 5);
globalThis.y = y;
globalThis.eval?.(
  "y.a = 'text'; y.z = [1]; delete y.b; Object.defineProperty(y, 'g', { get() { return 3; }, enumerable: true })",
);
console.log(show(y), y.a, show(f(y, 8)), show(f(make(), 1)));
