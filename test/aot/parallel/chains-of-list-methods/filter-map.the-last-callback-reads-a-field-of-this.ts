// .filter().map(): the last callback reads a field of `this` that a loop in front has read, and the field was defined again
class C {
  y = 32;
  m(n: number, out: any): number {
    for (; n > 0; n--) out.x = this.y;
    return [1.5].filter((p) => true).map((p) => this.y)[0];
  }
}
const c = new C();
Object.defineProperty(c, "y", { value: 32, writable: true, enumerable: true, configurable: true });
console.log(c.m(3, {}));
c.y = 7;
console.log(c.m(1, {}));
