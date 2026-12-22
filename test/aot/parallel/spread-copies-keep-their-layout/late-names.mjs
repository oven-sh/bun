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
const x = { a: 1 };
x.late = 2;
const y = f(x);
y.later = 3;
const z = f(y);
console.log(show(x), show(y), show(z), z.late + z.later);
for (const k of ["m", "n"]) z[k] = k;
console.log(show(f(z)));
