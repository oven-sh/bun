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
class Other {
  at(i) {
    return i * 2;
  }
}
class Ball {
  constructor() {
    this.m = { a: 1, c: new Tk(3) };
  }
  f(i) {
    return i & 1 ? { ...this.m, c: new Other() } : this.m;
  }
}
const ball = new Ball();
let t = 0;
for (let i = 0; i < 500; i++) t += ball.f(i).c.at(i);
console.log(t);
