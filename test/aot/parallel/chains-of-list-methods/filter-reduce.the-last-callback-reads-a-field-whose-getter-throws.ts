// .filter().reduce(): the last callback reads a field of `this` that a loop in front has read, and a getter that throws is laid over the field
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
Object.defineProperty(c, "y", { get() { throw new RangeError("no y"); }, configurable: true });
try { console.log(c.m(0, {})); } catch (error: any) { console.log(error.name, error.message); }
try { console.log(c.m(1, {})); } catch (error: any) { console.log(error.name, error.message); }
