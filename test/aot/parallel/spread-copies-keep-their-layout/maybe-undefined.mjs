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
const make = i => (i % 3 ? { a: i, b: 2 } : undefined);
let t = 0;
for (let i = 0; i < 30; i++) {
  const y = f(make(i));
  t += "a" in y ? y.a : 100;
}
console.log(t);
