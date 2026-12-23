// .map() alone, called in a loop: the callback reads a field of `this` that a loop in front has read, and the field becomes an accessor between two calls
class C {
  y = 32;
  m(n: number, out: any): number[] {
    for (; n > 0; n--) out.x = this.y;
    return [1.5].map((q) => this.y);
  }
}
const c = new C();
Object.getOwnPropertyDescriptor(c, "y");
let sum = 0;
for (let turn = 0; turn < 3; turn++) sum += c.m(3, {})[0];
console.log(sum);
c.y = 7;
for (let turn = 0; turn < 3; turn++) sum += c.m(1, {})[0];
console.log(sum);
let reads = 0;
Object.defineProperty(c, "y", { get() { return ++reads; }, configurable: true });
for (let turn = 0; turn < 3; turn++) sum += c.m(2, {})[0];
console.log(sum, reads);
Object.defineProperty(c, "y", { get() { throw new RangeError("no y"); }, configurable: true });
try { console.log(c.m(0, {})); } catch (error: any) { console.log(error.name, error.message); }
