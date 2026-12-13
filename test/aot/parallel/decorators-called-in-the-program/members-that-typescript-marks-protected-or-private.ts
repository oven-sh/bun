// `protected` and `private` of TypeScript are public members where the program runs: their decorators are told so.
const seen: string[] = [];
function log(value: any, context: any) {
  seen.push(context.kind + ":" + String(context.name) + ":" + context.static + ":" + context.private);
}
function twice(value: any, context: any) {
  return function (this: any, ...args: any[]) {
    return value.apply(this, args) * 2;
  };
}
class Base {
  @log protected size = 1;
  @log private count = 2;
  @log protected accessor label = "base";
  @log private accessor tag = "t";
  @log protected static made = 0;
  @log protected grow(by: number) {
    return this.size + by + this.count;
  }
  @twice private shrink(by: number) {
    return this.size - by;
  }
  @log protected get area() {
    return this.size * this.size;
  }
  @log private set area(value: number) {
    this.size = value;
  }
  @log protected static make() {
    Base.made++;
    return new this();
  }
  run(by: number) {
    return this.grow(by) + this.shrink(by) + this.area + this.label.length + this.tag.length;
  }
}
class Derived extends Base {
  @log protected override size = 3;
  @twice protected override grow(by: number) {
    return super.grow(by) + 1;
  }
  @log protected override get area() {
    return super.area + 1;
  }
  @log protected static override make() {
    return super.make();
  }
  static build() {
    return this.make();
  }
}
const rounds = Number(process.argv[2] ?? 10);
let total = 0;
for (let i = 0; i < rounds; i++) total += Derived.build().run(i) + new Base().run(i);
console.log(total, seen.join(" "));
console.log(Object.keys(new Derived()).join(","), Object.keys(Base.prototype).join(","));
