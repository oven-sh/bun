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
function f(p, q) {
  return { ...p, ...q };
}
console.log(show(f({ a: 1, b: 2 }, { b: 3, c: 4 })), show(f({ a: 1, b: 2 }, undefined)));
function g(p, q) {
  return { ...p, m: 1, ...q, n: 2 };
}
console.log(show(g({ x: 1, m: 2 }, { m: 3, n: 4 })), show(g({ x: 1, m: 2 }, { n: 4 })));
