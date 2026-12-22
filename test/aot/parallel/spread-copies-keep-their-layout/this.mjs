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
class Ball {
  constructor() {
    this.m = { a: 1, b: 2, c: new Tk(3) };
  }
  f(i) {
    return i & 1 ? { ...this.m, b: i } : this.m;
  }
}
const ball = new Ball();
let t = 0;
for (let i = 0; i < 500; i++) {
  const a = ball.f(i);
  t += a.a + a.c.at(i) + a.b;
}
console.log(t, show(ball.m));
