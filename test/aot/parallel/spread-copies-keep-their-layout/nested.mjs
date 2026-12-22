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
  return { ...p, inner: { ...p.inner, n: i } };
}
let s = { inner: { n: 0, k: "x" }, z: 1 };
const first = s;
for (let i = 0; i < 50; i++) s = f(s, i);
console.log(show(s), show(s.inner), show(first.inner));
