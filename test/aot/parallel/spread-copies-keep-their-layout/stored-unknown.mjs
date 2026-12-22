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
const k = JSON.parse('["a"]')[0];
x[k] = "text";
const y = f(x, 5);
console.log(y.a, y.a + 1, f(make(), 1).a + 1);
y[k] = 2.5;
console.log(y.a * 2, x.a, f(y, 1).a);
