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
  return { ...p, s: i };
}
const one = () => ({ a: 1, s: 2 }),
  two = () => ({ b: "x", s: 3, u: [1] });
const x = one(),
  y = two();
Object.freeze(x);
y.late = 4;
const z = two();
Reflect.deleteProperty(z, "u");
for (const p of [one(), two(), x, y, z, Object.setPrototypeOf(one(), null)]) {
  const q = f(p, 7);
  q.s++;
  console.log(show(q), show(p));
}
