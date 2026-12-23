// The program sets `Symbol.metadata` and lays a getter under it on `Function.prototype`, which changes one class by its identity.
(Symbol as { metadata?: symbol }).metadata ??= Symbol("Symbol.metadata");
function tag(target: Function, context: ClassDecoratorContext): void {
  context.metadata.own = 1;
}
class Above {
  hit(): number {
    return 1;
  }
}
Object.defineProperty(Function.prototype, Symbol.metadata, {
  configurable: true,
  get() {
    if (this === Above) Above.prototype.hit = () => 2;
    return null;
  },
});
@tag
class Below extends Above {}
console.log(new Below().hit(), new Above().hit(), (Below as any)[Symbol.metadata].own);
export {};
