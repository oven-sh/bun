// .filter().reduce(): the last callback reads a field of `this` that a loop in front has read, and the field becomes an accessor between two calls
class C {
  y = 32;
  m(n: number, out: any): number {
    for (; n > 0; n--) out.x = this.y;
    return [1.5].filter((p) => true).reduce((p, q) => this.y, 33);
  }
}
const c = new C();
Object.getOwnPropertyDescriptor(c, "y");
console.log(c.m(3, {}));
c.y = 7;
console.log(c.m(1, {}));
let reads = 0;
Object.defineProperty(c, "y", { get() { return ++reads; }, configurable: true });
console.log(c.m(2, {}), reads);
