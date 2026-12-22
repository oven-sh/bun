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
class R {
  #s = 1;
  constructor() {
    this.o = { a: 1, b: 2 };
  }
  step(i) {
    this.o = { ...this.o, b: i };
    return this;
  }
  get s() {
    return this.#s + this.o.b;
  }
}
const r = new R();
for (let i = 0; i < 100; i++) r.step(i);
console.log(r.s, show(r.o));
