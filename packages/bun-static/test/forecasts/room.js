// Prints the bytes that an instance takes, for constructors that have many stores and run few of them.
class Variant {
  constructor(n) {
    this.kind = n % 4;
    switch (this.kind) {
      case 0:
        this.a = this.b = this.c = n;
        break;
      case 1:
        this.d = this.e = this.f = n;
        break;
      case 2:
        this.g = this.h = this.i = n;
        break;
      case 3:
        this.j = this.k = this.l = n;
        break;
      default:
        this.m = this.n = this.o = this.p = this.q = this.r = this.s = this.t = this.u = this.v = this.w = n;
    }
  }
}
function Base(n) {
  const self = this;
  self.id = n;
  if (n < 0) self.a = self.b = self.c = self.d = self.e = self.f = self.g = self.h = self.i = self.j = n;
}
function Derived(n) {
  Base.call(this, n);
  this.weight = n;
}
Derived.prototype = Object.create(Base.prototype);

const COUNT = 400_000;
globalThis.kept = [Variant, Derived].map(Class => {
  const all = Array(COUNT).fill(null);
  const before = process.memoryUsage.rss();
  for (let n = 0; n < COUNT; n++) all[n] = new Class(n);
  console.log((process.memoryUsage.rss() - before) / COUNT);
  return all;
});

export {};
