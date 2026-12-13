// Where two members have one name, a decorator gets the function that the name has when it is called, and the last one written wins.
const order: string[] = [];
const wraps =
  (label: string): any =>
  (value: any, context: any) => {
    order.push(label + ":" + context.kind + ":" + typeof value);
    return function (this: any, ...rest: unknown[]) {
      return label + "(" + value.apply(this, rest) + ")";
    };
  };
class Twice {
  // @ts-ignore
  @wraps("first") get size(): string {
    return "one";
  }
  // @ts-ignore
  @wraps("second") get size(): string {
    return "two";
  }
  // @ts-ignore
  @wraps("third") run(): string {
    return "a";
  }
  // @ts-ignore
  @wraps("fourth") @wraps("fifth") run(): string {
    return "b";
  }
  @wraps("sixth") static get size(): string {
    return "static";
  }
}
const twice = new Twice();
console.log(twice.size, twice.run(), Twice.size, order.join(" "));
console.log(Object.keys(Object.getOwnPropertyDescriptor(Twice.prototype, "size")!).join(","));
export {};
