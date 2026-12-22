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
function f(p) {
  return { ...p };
}
const make = () => ({ a: 1, b: 2, c: 3 });
const x = make();
delete x.a;
x.a = 4;
console.log(show(f(x)), show(f(make())));
for (const k in f(x)) console.log(k);
