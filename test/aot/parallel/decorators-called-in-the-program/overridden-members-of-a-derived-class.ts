// Decorated members that a derived class overrides: each class has its own decorators, `super` reaches the member above,
// and the metadata of the derived class inherits from the metadata of the class above.
const seen: string[] = [];
function log(value: any, context: any) {
  seen.push(context.kind + ":" + String(context.name) + ":" + context.static + ":" + context.private);
  context.metadata[String(context.name)] = context.kind;
}
function twice(value: any, context: any) {
  context.metadata.twice = (context.metadata.twice ?? 0) + 1;
  return function (this: any, ...args: any[]) {
    return value.apply(this, args) * 2;
  };
}
@log
class Base {
  @log size = 1;
  @log accessor label = "base";
  @log static count = 0;
  @log grow(by: number) {
    return this.size + by;
  }
  @log get area() {
    return this.size * this.size;
  }
  @log #hidden = 3;
  @log #secret() {
    return this.#hidden;
  }
  reveal() {
    return this.#secret();
  }
}
@log
class Derived extends Base {
  @log override size = 2;
  @log override accessor label = "derived";
  @twice override grow(by: number) {
    return super.grow(by) + 1;
  }
  @log override get area() {
    return super.area + 1;
  }
  @log #hidden = 5;
  own() {
    return this.#hidden;
  }
}
class Plain extends Derived {
  override grow(by: number) {
    return super.grow(by) + 100;
  }
}
const rounds = Number(process.argv[2] ?? 10);
let total = 0;
for (let i = 0; i < rounds; i++) {
  const derived = new Derived();
  const plain = new Plain();
  total += derived.grow(i) + derived.area + derived.reveal() + derived.own() + plain.grow(i) + derived.label.length;
}
const key: symbol = (Symbol as any).metadata ?? Symbol.for("Symbol.metadata");
const base = (Base as any)[key];
const derived = (Derived as any)[key];
console.log(total, seen.join(" "));
console.log(Object.keys(base).join(","), Object.keys(derived).join(","), derived.twice, Object.getPrototypeOf(derived) === base, (Plain as any)[key] === derived);
console.log(Object.keys(new Derived()).join(","), Object.keys(Derived.prototype).join(","), Object.keys(Base.prototype).join(","));
