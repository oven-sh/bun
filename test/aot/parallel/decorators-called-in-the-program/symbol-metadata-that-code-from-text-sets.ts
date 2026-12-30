// Code that the compiler doesn't read sets `Symbol.metadata` ahead of the first decorated class: the classes hold their metadata under that symbol alone.
const own: symbol = new Function('return (Symbol.metadata ??= Symbol("mine"));')();
function tag(n: number) {
  return (target: Function, context: ClassDecoratorContext): void => {
    (context.metadata as any)["k" + n] = n;
  };
}
class Plain {
  p = 1;
}
@tag(1)
class A extends Plain {
  x = 1;
}
@tag(2)
class B extends A {
  y = 1;
}
const names: string[] = [];
for (const name in (B as any)[own]) names.push(name);
const registered = (B as any)[Symbol.for("Symbol.metadata")];
console.log(names.join(), Object.getOwnPropertySymbols(B).length, registered, new B().x + new B().p);
export {};
