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
async function f(p, i) {
  await 0;
  return { ...p, b: i };
}
function* g(p) {
  yield { ...p, a: 1 };
  yield { ...p, a: 2 };
}
const make = () => ({ a: 0, b: 2, c: new Tk(4) });
const y = await f(make(), 5);
console.log(show(y), y.c.at(1), [...g(make())].map(show).join(" | "));
