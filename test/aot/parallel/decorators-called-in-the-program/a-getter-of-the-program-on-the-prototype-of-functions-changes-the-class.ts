// The program lays a getter on `Function.prototype` under the key of the metadata. A decorated class asks it on the class above, which it changes.
const key = Symbol.for("Symbol.metadata");
function tag(target: Function, context: ClassDecoratorContext): void {
  context.metadata.own = 1;
}
class Plain {
  static made = 1;
  p = 1;
  hit(): number {
    return this.p;
  }
  total(): number {
    let sum = 0;
    for (let i = 0; i < 100; i++) sum += this.hit();
    return sum;
  }
}
Object.defineProperty(Function.prototype, key, {
  get() {
    this.prototype.hit = () => 2;
    this.prototype.added = 5;
    this.made = 9;
    return { above: 1 };
  },
  set(value) {
    Object.defineProperty(this, key, { value, writable: true, configurable: true, enumerable: true });
  },
  configurable: true,
});
const early = new Plain();
const before = early.total();
@tag
class Below extends Plain {
  x = 1;
}
const metadata = (Below as any)[key];
console.log(before, early.hit(), early.total(), new Below().hit(), new Below().total(), (early as any).added, Plain.made);
console.log(metadata.own, metadata.above);
export {};
