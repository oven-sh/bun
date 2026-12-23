// .filter().reduce(): the first callback reads a field of `this` that a loop in front has read, and the descriptor of the field was asked for
class C {
  y = 32;
  m(n: number, out: any): number {
    for (; n > 0; n--) out.x = this.y;
    return [1.5].filter((p) => this.y > 0).reduce((p, q) => p + q, 33);
  }
}
const c = new C();
Object.getOwnPropertyDescriptor(c, "y");
console.log(c.m(3, {}));
c.y = -1;
console.log(c.m(1, {}));
