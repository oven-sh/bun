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
class P {
  constructor() {
    this.a = 1;
    this.b = 2;
  }
  get up() {
    return 3;
  }
}
class Q extends P {
  constructor() {
    super();
    this.c = 4;
  }
}
function f(p, i) {
  return { ...p, b: i };
}
const y = f(new Q(), 9);
console.log(show(y), y.up, y instanceof P);
function g(p) {
  return { ...p };
}
console.log(show(g({ a: 1, b: 2 })), show(g(new P())));
