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
function f(o) {
  const { a = 1, b = 2, ...more } = { c: 3, ...o };
  return [a, b, show(more)];
}
console.log(f().join(), f({ a: 5 }).join(), f({ z: 1, c: 9 }).join());
function g(options) {
  options = { deep: false, depth: 3, ...options };
  return options.deep + "" + options.depth;
}
console.log(g(), g({ deep: true }), g({ depth: "x" }), g(null));
