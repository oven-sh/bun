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
const make = () => ({ a: 1, b: 2 });
for (const x of [
  undefined,
  null,
  make(),
  5,
  true,
  "hi",
  [1, 2],
  new Tk(1),
  () => 1,
  new Map([[1, 2]]),
  Symbol.iterator,
  5n,
])
  console.log(show(f(x, 5)));
