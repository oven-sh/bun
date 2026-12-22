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
  return {
    ...p,
    run(x) {
      return x + i + this.a;
    },
  };
}
const make = () => ({
  a: 1,
  run(x) {
    return x;
  },
});
const y = f(make(), 5);
console.log(y.run(1), make().run(1), f(y, 7).run(1));
