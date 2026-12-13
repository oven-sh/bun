// What a class inherits through a helper that hands back its argument is read as if the class named its base: no cache and no look for the prototype.
// COUNTER: SiteCacheEntriesAllocated <= 0
// COUNTER: ConstructPrototypeLookups <= 0
type Mixin = abstract new (...args: never[]) => object;
type Class = new (...args: never[]) => object;
function compose<B extends Class, M extends Mixin>(base: B, ...mixins: M[]): (new (...args: ConstructorParameters<B>) => InstanceType<M> & InstanceType<B>) & Omit<B, "prototype">;
function compose(base: Class, ...mixins: Mixin[]): Class {
  if (mixins.length === 0) return base;
  return base;
}
class Shape {
  width = 3;
  height = 4;
  area(): number { return this.width * this.height; }
  total(count: number): number { let sum = 0; for (let i = 0; i < count; i++) sum += this.area(); return sum; }
}
abstract class Tagged extends Shape {}
class Composite extends compose(Shape, Tagged) {
  depth = 5;
  volume(): number { return this.area() * this.depth; }
}
const composite = new Composite();
let sum = 0;
for (let i = 0; i < 1000; i++) { composite.width = i & 7; sum += composite.volume() + composite.total(10); }
console.log(sum);
