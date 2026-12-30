// A class extends what a helper returns: every `return` of it names its first parameter, so the class has that argument as its base.
type Class = new (...args: any[]) => object;
type Added<Ms extends Class[]> = Ms extends [infer M extends Class, ...infer Rest extends Class[]] ? InstanceType<M> & Added<Rest> : unknown;
type Composed<B extends Class, Ms extends Class[]> = (new (...args: ConstructorParameters<B>) => Added<Ms> & InstanceType<B>) & Omit<B, "prototype">;

const pending: Class[] = [];
function compose<B extends Class, Ms extends Class[]>(base: B, ...mixins: Ms): Composed<B, Ms>;
function compose(base: Class, ...mixins: Class[]): Class {
  if (mixins.length === 0) return base;
  pending.push(...mixins);
  return base;
}
function lay(target: Class): void {
  for (const mixin of pending.splice(0))
    for (const key of Object.getOwnPropertyNames(mixin.prototype))
      if (key !== "constructor") Object.defineProperty(target.prototype, key, Object.getOwnPropertyDescriptor(mixin.prototype, key)!);
}

class Shape {
  static made = 0;
  width: number;
  constructor(width: number, public height = 4) { this.width = width; Shape.made++; }
  area(): number { return this.width * this.height; }
  total(count: number): number { let sum = 0; for (let i = 0; i < count; i++) sum += this.area() + i; return sum; }
  get label(): string { return "shape " + this.width; }
}
class Tagged extends Shape { tag(): string { return "tag " + this.area(); } }
class Named extends Shape { name(): string { return "name " + this.label; } }

class Composite extends compose(Shape, Tagged, Named) {
  depth = 5;
  area(): number { return super.area() * this.depth; }
  get label(): string { return super.label + " x " + this.depth; }
}
lay(Composite);
class Alone extends compose(Shape) { depth = 6; volume(): number { return this.area() * this.depth; } }
class Twice extends compose(compose(Shape, Tagged), Named) { depth = 7; }
lay(Twice);
class Below extends Composite { area(): number { return super.area() + 1; } }

const composite = new Composite(3), alone = new Alone(2, 9), twice = new Twice(8), below = new Below(1);
console.log(composite.total(50), composite.tag(), composite.name(), JSON.stringify(composite));
console.log(alone.total(50), alone.volume(), alone.label, "tag" in alone, JSON.stringify(alone));
console.log(twice.total(50), twice.tag(), twice.name(), JSON.stringify(twice));
console.log(below.total(50), below.tag(), below.name(), below instanceof Shape, below instanceof Composite);
console.log(Object.getPrototypeOf(Composite) === Shape, Composite.made, Shape.made, Object.keys(composite).join());

// The base changes behind the build's back: what the classes below it inherit changes with it.
(Shape.prototype as any).area = function (this: Shape) { return this.width + 100; };
console.log(composite.area(), alone.area(), twice.total(3), below.area());

// A helper that may hand back another class says nothing about the base.
class Other { area(): number { return -1; } }
function pick(base: any, other: any): any { if (other) return other; return base; }
class Kept extends pick(Shape, null) { depth = 1; }
class Switched extends pick(Shape, Other) { depth = 2; }
console.log(new Kept(5).area(), new Switched(5).area(), new Switched(5) instanceof Shape);
