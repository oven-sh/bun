// .filter().map(): the last callback reads a field of `this` that may be absent and a loop in front has read. The object loses the field, and a getter on the prototype answers between two calls
class C {
  y?: number;
  m(n: number, out: any): any {
    for (; n > 0; n--) out.x = this.y;
    return [1.5].filter((p) => true).map((p) => this.y)[0];
  }
}
const c = new C();
Object.getOwnPropertyDescriptor(c, "y");
console.log(c.m(3, {}));
delete c.y;
let reads = 0;
Object.defineProperty(C.prototype, "y", { get() { return ++reads; }, configurable: true });
console.log(c.m(3, {}), reads);
Object.defineProperty(C.prototype, "y", { get() { throw new RangeError("no y"); }, configurable: true });
try { console.log(c.m(0, {})); } catch (error: any) { console.log(error.name, error.message); }
