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
let t = 0;
for (let i = 0; i < 100; i++) {
  const y = f(i & 1 ? { a: 1, b: 2 } : { c: "x", b: 4 }, i);
  t += (y.a ?? 10) + y.b + (y.c ? 1 : 0);
}
console.log(t);
