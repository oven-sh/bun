// .filter().reduce() in a loop: the last callback reads a field of the object of the turn that an inner loop in front has read. The loop keeps the one loop of the two calls in its typed copy
// STATISTIC: CallbackChainsFused >= 2
class C {
  y = 32;
  m(n: number, out: any, list: C[]): number {
    let r = 0;
    for (let i = 0; i < list.length; i++) { const o = list[i]; for (let k = 0; k < n; k++) out.x = o.y; r += [1.5].filter((p) => true).reduce((p, q) => o.y, 33); out.r = r; }
    return r;
  }
}
const c = new C();
Object.defineProperty(c, "y", { value: 32, writable: true, enumerable: true, configurable: true });
const d = new C();
const out: any = {};
console.log(c.m(3, out, [c, d, c]), out.x, out.r);
c.y = 7; d.y = 9;
console.log(c.m(3, out, [c, d, c]), out.x, out.r);
let reads = 0;
Object.defineProperty(d, "y", { get() { reads++; return 100 + reads; }, configurable: true });
console.log(c.m(3, out, [c, d, c]), reads, out.x, out.r);
console.log(c.m(2, out, [d, d, c, d]), reads, out.x, out.r);
console.log(c.m(0, out, [d, c, d, c]), reads, out.x, out.r);
console.log(c.m(4, out, []), reads, out.x, out.r);
Object.defineProperty(d, "y", { get() { reads++; if (reads % 3 == 0) throw new RangeError("y " + reads); return reads; }, configurable: true });
for (const n of [0, 1, 2, 3, 0, 1]) {
  try { console.log("ok", c.m(n, out, [c, d, c, d]), reads, out.x, out.r); } catch (error: any) { console.log("threw", error.name, error.message, reads, out.x, out.r); }
}
