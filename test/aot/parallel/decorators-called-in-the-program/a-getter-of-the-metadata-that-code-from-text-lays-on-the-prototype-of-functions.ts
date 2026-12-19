// Code that the compiler doesn't read lays a getter on `Function.prototype`. It answers for a class without metadata, and it gets that class.
const receivers: unknown[] = [];
const lay = new Function(
  "receivers",
  `Object.defineProperty(Function.prototype, Symbol.for("Symbol.metadata"), {
    get() { receivers.push(this); return { above: 1 }; },
    configurable: true,
  });`,
);
lay(receivers);
function tag(target: Function, context: ClassDecoratorContext): void {
  context.metadata.own = 1;
}
class Plain {
  p = 1;
}
@tag
class A extends Plain {
  x = 1;
}
const metadata = (A as any)[Symbol.for("Symbol.metadata")];
console.log(metadata.own, metadata.above, receivers.length, receivers[0] === Plain, new A().x + new A().p);
export {};
