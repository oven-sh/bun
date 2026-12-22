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
const a = { a: 1, b: 2, c: new Tk(3) };
const q = f(a);
q.a = 9;
q.c = 5;
console.log(show(a), show(q), a.c.at(1), q === a);
