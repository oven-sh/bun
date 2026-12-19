// A class decorator that returns another class replaces the binding, and the metadata of the decorators goes on the class that is left.
// STATISTIC: AccessesUnknown <= 100
const metadata = Symbol.for("Symbol.metadata");
const tags = (value: unknown, context: any): void => {
  context.metadata[String(context.name)] = context.kind;
};
function replaces(value: any, context: any): any {
  context.metadata.replaced = value.name;
  return class Other extends value {
    extra = 3;
  };
}
function keepsIt(value: any): any {
  return value;
}
@replaces
@keepsIt
class Point {
  @tags x = 1;
  @tags static origin = 0;
  static self(): unknown {
    return Point;
  }
}
@tags
class Heir extends Point {
  @tags y = 2;
}
const point: any = new Point();
const heir: any = new Heir();
console.log(Point.name, point.x, point.extra, Point.self() === Point, Object.getPrototypeOf(Point).name);
console.log(JSON.stringify((Point as any)[metadata]), Object.hasOwn(Object.getPrototypeOf(Point), metadata));
console.log(JSON.stringify((Heir as any)[metadata]), heir.x + heir.y + heir.extra);
console.log(Object.getPrototypeOf((Heir as any)[metadata]) === (Point as any)[metadata]);
export {};
