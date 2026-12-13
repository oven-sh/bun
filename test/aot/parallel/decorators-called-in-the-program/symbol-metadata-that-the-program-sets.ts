// The line that TypeScript asks for where `Symbol.metadata` is missing: classes hold their metadata under that symbol, and not under the registered one.
(Symbol as any).metadata ??= Symbol("Symbol.metadata");
(Function.prototype as any)[(Symbol as any).metadata] = null;
const key: symbol = (Symbol as any).metadata;
function tag(target: Function, context: ClassDecoratorContext): void {
  (context.metadata as any)[target.name] = 1;
}
class Plain {
  p = 1;
}
@tag
class A extends Plain {
  x = 1;
}
@tag
class B extends A {
  y = 1;
}
const names: string[] = [];
for (const name in (B as any)[key]) names.push(name);
console.log(names.join(), (Plain as any)[key], (B as any)[Symbol.for("Symbol.metadata")], new B().x + new B().p);
export {};
