// An object that takes many fields and never leaves its function: the plan lays its references narrow (Cell32), its truth values in a byte (OptionalBoolean), its whole numbers and fractions raw.
// A descriptor written in place that says yes to everything writes each straight into its slot, in the slot's own form; a reference laid so is seen by the collector.
// COUNT: operation:operationAOTDefineOwnProperty = 0
class Point {
  constructor(x) {
    this.x = x;
  }
}
function many(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const o = {};
    Object.defineProperty(o, "i0", { value: i & 7, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "i1", { value: i & 15, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "i2", { value: i & 31, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "t0", { value: (i & 1) === 1, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "t1", { value: (i & 2) === 2, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "p0", { value: new Point(i), enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "p1", { value: new Point(i + 1), enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "d0", { value: i + 0.5, enumerable: true, writable: true, configurable: true });
    s += o.i0 + o.i1 + o.i2 + (o.t0 ? 1 : 0) + (o.t1 ? 2 : 0) + o.p0.x + o.p1.x + o.d0;
  }
  return s;
}
function acrossCollections(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const o = {};
    Object.defineProperty(o, "i0", { value: i & 7, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "i1", { value: i & 15, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "i2", { value: i & 31, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "t0", { value: (i & 1) === 1, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "t1", { value: (i & 2) === 2, enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "p0", { value: new Point(i), enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "p1", { value: new Point(i + 1), enumerable: true, writable: true, configurable: true });
    Object.defineProperty(o, "d0", { value: i + 0.5, enumerable: true, writable: true, configurable: true });
    Bun.gc(true);
    let litter = 0;
    for (let j = 0; j < 200; j++) litter += new Point(j).x;
    Bun.gc(true);
    s += o.i0 + o.i1 + o.i2 + (o.t0 ? 1 : 0) + (o.t1 ? 2 : 0) + o.p0.x + o.p1.x + o.d0 + litter;
  }
  return s;
}
console.log(many(3000), many(2), acrossCollections(6));
