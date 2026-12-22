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
function f(p, k, v) {
  return { ...p, [k]: v };
}
const make = () => ({ a: 1, b: 2 });
console.log(
  show(f(make(), "a", 9)),
  show(f(make(), "z", 9)),
  show(f(make(), "0", 9)),
  show(f(make(), "__proto__", { q: 1 })),
  f(make(), "__proto__", { q: 1 }).q,
);
