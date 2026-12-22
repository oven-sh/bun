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
const x = Object.setPrototypeOf(make(), { inherited: 1 });
const y = f(x, 5);
console.log(show(y), y.inherited, show(f(make(), 2)));
const n = Object.setPrototypeOf(make(), null);
console.log(show(f(n, 1)));
const q = f(make(), 3);
Object.setPrototypeOf(q, { up: 2 });
console.log(q.up, f(q, 1).up);
