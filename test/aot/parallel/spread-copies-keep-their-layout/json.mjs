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
const rows = JSON.parse('[{"a":1,"b":2},{"b":3,"a":4},{"a":5}]');
console.log(rows.map(r => show(f(r, 6))).join(" "), show(f({ a: 1, b: 2 }, 7)));
