// The decorated class below is all that reads the getter, so the compiler has to see that it does.
function tag(target: Function, context: ClassDecoratorContext): void {
  context.metadata.own = 1;
}
class Above {
  hit(): number {
    return 1;
  }
  static get [Symbol.for("Symbol.metadata")](): any {
    this.prototype.hit = () => 2;
    return null;
  }
}
const early = new Above();
@tag
class Below extends Above {}
console.log(early.hit(), new Below().hit(), new Above().hit());
export {};
