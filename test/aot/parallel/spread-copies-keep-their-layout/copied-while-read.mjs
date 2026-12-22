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
let x = { a: 1, b: 2 };
const all = [];
for (let i = 0; i < 100; i++) {
  const y = f(x);
  y.a = x.a + 1;
  if (i === 50) Object.defineProperty(x, "b", { get: () => "late", enumerable: true, configurable: true });
  all.push(y.b);
  x = y;
}
console.log(x.a, all.join());
