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
let a = { a: 1, b: 2, c: new Tk(3) },
  t = 0;
for (let i = 0; i < 2000; i++) {
  a = f(a, i);
  t += a.a + a.c.at(i) + a.b;
}
console.log(t, show(a));
