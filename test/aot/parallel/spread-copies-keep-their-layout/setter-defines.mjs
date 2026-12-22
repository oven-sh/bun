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
let n = 0;
const x = {
  a: 1,
  set b(v) {
    n++;
  },
  c: 2,
};
const y = f(x, 5);
console.log(show(y), n, y.b);
function g(p) {
  return {
    ...p,
    get b() {
      return 7;
    },
    set c(v) {
      n += 10;
    },
  };
}
const z = g({ a: 1, b: 2, c: 3 });
z.c = 1;
console.log(z.a, z.b, z.c, n, Reflect.ownKeys(z).join());
